/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Selection, ForwardPorts } from './ForwardDiscussion';

type DocumentKind = 'document' | 'contracts' | 'permit_documents' | 'our_companies';
type DocumentKey = { kind: DocumentKind; ownerId: string; fileId: string; companyId?: string };
type CommentKey = { kind: 'run' | 'shipment'; id: string };
export type Reference = {
  kind: DocumentKind | 'run' | 'shipment';
  ownerId: string;
  fileId: string;
  companyId?: string;
  fingerprint: string;
};
type Details = { name: string; size?: number; canDownload: boolean };
type Choice = Reference & Details & { selectionId?: string };
type Stored = Reference & { messageId: string; position: number };
export type FileSource = Selection | { kind: DocumentKind; id: string; ownerId: string; companyId?: string };
export type FileSend = {
  chatId: string;
  requestId: string;
  source: FileSource;
  files: { id: string; version: string }[];
  textVersion?: string;
};
export type ForwardPart = Pick<FileSend, 'source' | 'files' | 'textVersion'>;
export const maximumSelection = 50;
export const maximumFiles = 10;
class RejectedBatch extends Error {
  constructor(readonly result: 'changed' | 'invalid' | 'denied' | 'conflict') {
    super(result);
  }
}

export interface FilePorts<T> extends Pick<ForwardPorts<T>, 'read' | 'transaction'> {
  digest(value: string): string;
  files(keys: CommentKey[], selection?: Selection, tx?: T): Promise<Choice[]>;
  document(key: DocumentKey, tx?: T): Promise<(Details & { fingerprint: string }) | undefined>;
  write(
    input: {
      actorId: string;
      chatId: string;
      requestId: string;
      version: string;
      text: string;
      source: { kind: 'run' | 'shipment' | 'file'; id: string };
      files: Reference[];
    },
    tx: T,
  ): Promise<'denied' | 'invalid' | 'ok' | 'conflict'>;
  processLinks?(ids: string[], selection?: Selection, tx?: T): Promise<Stored[]>;
  links(actor: string, chatId: string, ids: string[], tx?: T): Promise<Stored[]>;
  download(link: Reference): Promise<{ filename: string; content: unknown } | undefined>;
  preview(key: DocumentKey, fingerprint: string): Promise<unknown>;
}

function comment(source: FileSource): source is Selection {
  return source.kind === 'process' || source.kind === 'shipment' || source.kind === 'run';
}
function documentKey(link: Reference): DocumentKey | undefined {
  const { kind, fileId, ownerId, companyId } = link;
  if (kind === 'run' || kind === 'shipment') return;
  return { kind, fileId, ownerId, ...(companyId && { companyId }) };
}

export class ForwardFiles<T> {
  constructor(
    private readonly ports: FilePorts<T>,
    private readonly actor: string,
  ) {}

  private async choices(source: FileSource, tx?: T): Promise<Choice[]> {
    if (comment(source)) {
      const files = await this.ports.files(
        [{ kind: source.kind === 'shipment' ? 'shipment' : 'run', id: source.id }],
        source,
        tx,
      );
      if (files.length || source.kind === 'shipment' || !this.ports.processLinks) return files;
      const links = await this.ports.processLinks([source.id], source, tx);
      const visible = (await this.resolveLinks(links, tx)).get(source.id);
      return links.flatMap((link) => {
        const details = visible?.get(link.position);
        return details ? [{ ...link, ...details, selectionId: String(link.position + 1) }] : [];
      });
    }
    const { id: fileId, kind, ownerId, companyId } = source;
    const key = { kind, fileId, ownerId, ...(companyId && { companyId }) };
    const file = await this.ports.document(key, tx);
    return file ? [{ ...key, ...file }] : [];
  }

  async preview(source: FileSource) {
    const files = await this.choices(source);
    const row = comment(source) ? await this.ports.read(source) : undefined;
    if (!files.length && (!row || row.text.length > 10000)) return;
    return {
      files: files.map(({ fileId, selectionId, name, fingerprint }) => ({
        id: selectionId ?? fileId,
        name,
        version: fingerprint,
      })),
      ...(row && row.text.length <= 10000 && { text: row.text, version: row.version }),
    };
  }

  async previewBatch(sources: Selection[]) {
    const previews = [];
    for (const source of sources) {
      const preview = await this.preview(source);
      if (!preview) return;
      previews.push(preview);
    }
    return previews;
  }

  send(input: FileSend) {
    return this.ports.transaction((tx) => this.writePart(input, tx));
  }

  async sendBatch(chatId: string, requestId: string, items: ForwardPart[]) {
    const keys = new Set(items.map(({ source }) => (source.kind === 'shipment' ? 'shipment:' : 'run:') + source.id));
    if (
      !items.length ||
      items.length > maximumSelection ||
      keys.size !== items.length ||
      items.some((item) => !comment(item.source)) ||
      items.reduce((count, item) => count + item.files.length, 0) > maximumSelection
    )
      return 'invalid';
    // The first row binds the retry key to the entire ordered selection.
    const batch = this.ports.digest(JSON.stringify(items));
    try {
      return await this.ports.transaction(async (tx) => {
        for (const [index, item] of items.entries()) {
          const key = index === 0 ? requestId : this.ports.digest(requestId + ':' + index).slice(0, 32);
          const result = await this.writePart({ ...item, chatId, requestId: key }, tx, batch);
          if (result !== 'ok') throw new RejectedBatch(result);
        }
        return 'ok' as const;
      });
    } catch (error) {
      if (error instanceof RejectedBatch) return error.result;
      throw error;
    }
  }

  private async writePart({ source, files, textVersion, requestId, chatId }: FileSend, tx: T, batch?: string) {
    if (
      (!files.length && !(batch && textVersion)) ||
      files.length > maximumFiles ||
      new Set(files.map((item) => item.id)).size !== files.length
    )
      return 'invalid';
    const choices = files.length ? await this.choices(source, tx) : [];
    const selected: Reference[] = [];
    for (const file of files) {
      const item = choices.find((row) => (row.selectionId ?? row.fileId) === file.id);
      if (!item) return 'denied';
      if (file.version !== item.fingerprint) return 'changed';
      const { kind, fileId, ownerId, fingerprint, companyId } = item;
      selected.push({ kind, fileId, ownerId, fingerprint, ...(companyId && { companyId }) });
    }
    const row = textVersion && comment(source) ? await this.ports.read(source, tx) : undefined;
    if (textVersion && !row) return 'denied';
    if (row && row.version !== textVersion) return 'changed';
    const version = this.ports.digest(JSON.stringify([source, selected, textVersion, ...(batch ? [batch] : [])]));
    return this.ports.write(
      {
        actorId: this.actor,
        chatId,
        requestId,
        version,
        files: selected,
        text: row?.text ?? (files.length === 1 ? 'Файл' : 'Файлы'),
        source: row ? { kind: row.kind, id: row.id } : { kind: 'file', id: selected[0].fileId },
      },
      tx,
    );
  }

  private links(chatId: string | undefined, ids: string[], tx?: T) {
    if (chatId === undefined) return this.ports.processLinks?.(ids, undefined, tx) ?? [];
    return this.ports.links(this.actor, chatId, ids, tx);
  }

  async details(chatId: string | undefined, ids: string[], tx?: T) {
    return this.resolveLinks(await this.links(chatId, ids, tx), tx);
  }

  private async resolveLinks(links: Stored[], tx?: T) {
    const keys = new Map<string, CommentKey>();
    for (const { kind, ownerId } of links)
      if (kind === 'run' || kind === 'shipment') keys.set(kind + ':' + ownerId, { kind, id: ownerId });
    const attachments = keys.size ? await this.ports.files([...keys.values()], undefined, tx) : [];
    const docs = new Map<string, Awaited<ReturnType<FilePorts<T>['document']>>>();
    const result = new Map<string, Map<number, Details>>();
    for (const link of links) {
      const key = documentKey(link);
      const index = JSON.stringify(key);
      if (key && !docs.has(index)) docs.set(index, await this.ports.document(key, tx));
      const info = key
        ? docs.get(index)
        : attachments.find(
            (row) => row.kind === link.kind && row.ownerId === link.ownerId && row.fileId === link.fileId,
          );
      if (!info || info.fingerprint !== link.fingerprint) continue;
      const group = result.get(link.messageId) ?? new Map<number, Details>();
      group.set(link.position, { name: info.name, size: info.size, canDownload: info.canDownload });
      result.set(link.messageId, group);
    }
    return result;
  }

  async canForward(chatId: string, messageId: string, count: number, tx?: T) {
    return (await this.details(chatId, [messageId], tx)).get(messageId)?.size === count;
  }

  async get(chatId: string | undefined, messageId: string, position: number, download: boolean) {
    const links = await this.links(chatId, [messageId]);
    const link = links.find((item) => item.messageId === messageId && item.position === position);
    if (!link) return;
    if (download) {
      const file = await this.ports.download(link);
      if (file) return { file };
    } else {
      const key = documentKey(link);
      const preview = key && (await this.ports.preview(key, link.fingerprint));
      if (preview) return { preview };
    }
  }
}
