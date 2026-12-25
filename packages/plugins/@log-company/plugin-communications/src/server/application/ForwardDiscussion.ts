/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type Selection = { kind: 'run' | 'process' | 'shipment'; id: string; ownerId: string };
type Key = { kind: 'run' | 'shipment'; id: string };
type Comment = Key & { version: string; text: string };
export type SendInput = Selection & { chatId: string; version: string; requestId: string };
type ChatResult = 'ok' | 'invalid' | 'denied' | 'conflict';

export interface ForwardPorts<T> {
  transaction<R>(work: (tx: T) => Promise<R>): Promise<R>;
  read(source: Selection, tx?: T): Promise<Comment | undefined>;
  write(
    input: { chatId: string; actorId: string; source: Key; version: string; requestId: string; text: string },
    tx: T,
  ): Promise<ChatResult>;
  list(actorId: string, chatId: string, messageIds: string[]): Promise<(Key & { messageId: string })[]>;
  details(keys: Key[]): Promise<(Key & { label: string; author?: string })[]>;
  open(key: Key): Promise<string | undefined>;
}

export class ForwardDiscussion<T> {
  constructor(
    private readonly ports: ForwardPorts<T>,
    private readonly actorId: string,
  ) {}

  async preview(selection: Selection) {
    const row = await this.ports.read(selection);
    if (!row) return;
    return { text: row.text, version: row.version };
  }

  send(input: SendInput) {
    return this.ports.transaction(async (tx) => {
      const row = await this.ports.read(input, tx);
      if (!row) return 'denied';
      if (row.version !== input.version) return 'changed';
      return this.ports.write(
        {
          chatId: input.chatId,
          actorId: this.actorId,
          source: { kind: row.kind, id: row.id },
          version: row.version,
          requestId: input.requestId,
          text: row.text,
        },
        tx,
      );
    });
  }

  async details(chatId: string, ids: string[]) {
    const links = await this.ports.list(this.actorId, chatId, ids);
    const result = new Map<string, { label: string; author?: string }>();
    if (!links.length) return result;
    const visible = await this.ports.details(links);
    for (const link of links) {
      const row = visible.find((item) => item.kind === link.kind && item.id === link.id);
      if (row) result.set(link.messageId, { label: row.label, ...(row.author && { author: row.author }) });
    }
    return result;
  }

  async open(chatId: string, messageId: string) {
    const [source] = await this.ports.list(this.actorId, chatId, [messageId]);
    if (source) return this.ports.open(source);
  }
}
