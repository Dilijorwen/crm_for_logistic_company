/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DocumentFolderRecord, ProcessDocumentRecord } from './ports/ProcessDocumentsRepository';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';

function timestamp(value: Date | string | null | undefined) {
  return value == null ? null : new Date(value).getTime();
}

function fileSnapshot(file: ProcessDocumentRecord) {
  return [file.id, file.folderId, file.title, file.storageKey, file.fileSize, timestamp(file.updatedAt)];
}

function byId(a: { id: string }, b: { id: string }) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export class DocumentDeletionVersions {
  constructor(private readonly digest: (value: string) => string) {}

  file(file: ProcessDocumentRecord): string {
    const snapshot = fileSnapshot(file);
    if (file.sharedIdentity) snapshot.push(file.sharedIdentity);
    return this.digest(JSON.stringify(snapshot));
  }

  folder(folders: readonly DocumentFolderRecord[], files: readonly ProcessDocumentRecord[], shared: string | null) {
    // Search and deletion can enumerate the same tree in a different order.
    return this.digest(
      JSON.stringify([
        [...folders]
          .sort(byId)
          .map(({ id, parentFolderId, title, updatedAt }) => [id, parentFolderId, title, timestamp(updatedAt)]),
        [...files].sort(byId).map(fileSnapshot),
        shared,
      ]),
    );
  }

  assertCurrent(expected: string | undefined, current: string) {
    if (expected !== current) {
      throw new ProcessDocumentsError(
        'DOCUMENT_ACCESS_CONFLICT',
        'Состав папки или файл изменился. Обновите список документов и подтвердите удаление заново.',
      );
    }
  }
}
