/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DocumentScopeService } from './DocumentScopeService';
import { recordMatchesScope, type DocumentScope } from '../domain/documents/DocumentScope';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { isSharedDocumentKey, type SharedFileVersion } from './ports/DocumentShare';
import type { SharedProcessDocuments } from './SharedProcessDocuments';
import type { DocumentStorage } from './ports/DocumentStorage';
import type { DocumentActor, ProcessDocumentRecord, TransactionContext } from './ports/ProcessDocumentsRepository';

export interface DownloadProcessDocumentInput {
  documentId: string;
  draftToken: string | null;
  actor: DocumentActor;
  operation?: 'read' | 'download';
  archive?: {
    scope: DocumentScope;
    folderId: string | null;
    title: string;
    modified?: Date | string | null;
    size: number;
    storageKey: string;
    sharedVersion?: SharedFileVersion;
  };
}

export class DownloadProcessDocument {
  constructor(
    private readonly scopeService: DocumentScopeService,
    private readonly storage: DocumentStorage,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  private requireShare() {
    if (!this.shared) {
      throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Сетевая папка документов недоступна.');
    }
    return this.shared;
  }

  sharedVersion(scope: DocumentScope, file: ProcessDocumentRecord, transaction?: TransactionContext) {
    return this.requireShare().fileVersion(scope, file, transaction);
  }

  async execute(input: DownloadProcessDocumentInput) {
    let document = await this.scopeService.requireDocument(input.documentId);
    const scope = await this.scopeService.resolveForDocument(
      document,
      input.draftToken,
      input.operation ?? 'download',
      input.actor,
    );
    const expected = input.archive;
    if (
      expected &&
      (!recordMatchesScope(document, expected.scope) ||
        document.folderId !== expected.folderId ||
        document.title !== expected.title ||
        document.fileSize !== expected.size ||
        document.storageKey !== expected.storageKey ||
        new Date(document.updatedAt ?? document.createdAt ?? 0).getTime() !==
          new Date(expected.modified ?? 0).getTime())
    ) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Документ изменился. Обновите список.');
    }
    if (!expected && this.shared?.supports(scope) && !isSharedDocumentKey(document.storageKey)) {
      const { files } = await this.shared.refresh(scope, document.folderId, input.actor);
      const current = files.find(({ id }) => id === input.documentId);
      if (!current) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Документ в сетевой папке не найден.');
      document = current;
    }
    if (isSharedDocumentKey(document.storageKey)) {
      const shared = this.requireShare();
      const file = expected
        ? await shared.openArchive(scope, document, expected.sharedVersion)
        : await shared.open(scope, document);
      return { ...file, filename: document.title, mimeType: document.mimeType };
    }
    return {
      content: await this.storage.open(document.storageKey),
      filename: document.title,
      mimeType: document.mimeType || 'application/octet-stream',
      size: document.fileSize,
    };
  }
}
