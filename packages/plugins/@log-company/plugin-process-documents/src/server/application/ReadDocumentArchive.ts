/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { maxArchiveDepth, type ArchiveNode, type ArchiveTarget } from '../../contracts/documentArchive';
import { documentRecordId } from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { type DocumentDrive, type DriveFolder, type DriveFile } from './DocumentDrive';

export interface ArchiveFolder extends ArchiveNode {
  kind: 'folder';
  children: Array<ArchiveFolder | ArchiveFile>;
}

export interface ArchiveFile extends ArchiveNode {
  kind: 'file';
  version?: number;
  open: DriveFile['open'];
}

function assertDepth(depth: number) {
  if (depth > maxArchiveDepth) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Слишком много уровней вложенности папок.');
  }
}

function archiveFile(file: DriveFile, path: string[], allowed: boolean): ArchiveFile {
  const canDownload = allowed && file.canDownload && !file.unavailable;
  const version = file.modified == null ? undefined : new Date(file.modified).getTime();
  return {
    id: JSON.stringify([...path, 'file', file.attachmentOwnerId, file.id]),
    title: file.title,
    kind: 'file',
    size: file.size,
    ...(Number.isFinite(version) && { version }),
    ...(file.unavailable && { unavailable: true }),
    canDownload,
    async open() {
      if (!canDownload) throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права скачивать документ.');
      // Reuse the ordinary download operation so access is checked again when the stream is opened.
      return file.open();
    },
  };
}

export class ReadDocumentArchive {
  constructor(
    private readonly drive: DocumentDrive,
    private readonly signal?: { throwIfAborted(): void },
  ) {}

  async execute({ path }: ArchiveTarget): Promise<ArchiveFolder> {
    if (
      !Array.isArray(path) ||
      !path.length ||
      !path.every((key) => typeof key === 'string' && key.length) ||
      (path[0] !== 'ved' && !documentRecordId(path[0].split(':')[1]))
    ) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Выберите папку компании.');
    }
    assertDepth(path.length);
    const company = path[0].startsWith('company:');
    let current = company ? this.drive.companies() : path[0] === 'ved' ? this.drive.ved() : this.drive.direct(path[0]);
    let allowed = true;
    for (const childKey of company ? path : path.slice(1)) {
      this.signal?.throwIfAborted();
      const listing = await current.list({ childKey });
      const next = listing.entries.find((item) => item.kind === 'folder' && item.key === childKey);
      if (!next || next.kind !== 'folder') {
        throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка не найдена.');
      }
      // A linked cargo order is a separate scope, but it cannot grant download past its parent.
      allowed = allowed && listing.folderDownload !== false;
      current = next;
    }
    return this.collect(current, path, allowed);
  }

  private async collect(folder: DriveFolder, path: string[], allowed: boolean): Promise<ArchiveFolder> {
    this.signal?.throwIfAborted();
    const listing = await folder.list().catch((error: unknown) => {
      if (
        error instanceof ProcessDocumentsError &&
        ['DOCUMENT_SHARE_UNAVAILABLE', 'DOCUMENT_SHARE_ACCESS_DENIED'].includes(error.code)
      )
        return { entries: [], folderDownload: false, storageIssue: true };
      throw error;
    });
    if (listing.entries.length) assertDepth(path.length + 1);
    const children: ArchiveFolder['children'] = [];
    const seen = new Set<string>();
    const canDownload = allowed && listing.folderDownload !== false;
    for (const entry of listing.entries) {
      if (entry.kind === 'file') {
        const file = archiveFile(entry, path, canDownload);
        if (!seen.has(file.id)) children.push(file);
        seen.add(file.id);
        continue;
      }
      if (seen.has(entry.key)) continue;
      seen.add(entry.key);
      try {
        children.push(await this.collect(entry, [...path, entry.key], canDownload));
      } catch (error) {
        if (
          error instanceof ProcessDocumentsError &&
          ['DOCUMENT_ACCESS_DENIED', 'SHIPMENT_ACCESS_DENIED'].includes(error.code)
        )
          continue;
        throw error;
      }
    }
    return {
      id: JSON.stringify(path),
      title: folder.title,
      folderKey: folder.key,
      kind: 'folder',
      ...(!listing.storageIssue && children.every((node) => node.empty) && { empty: true }),
      ...(listing.storageIssue && { unavailable: true }),
      canDownload: children.some((child) => child.canDownload),
      children,
    };
  }
}
