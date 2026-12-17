/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DocumentScopeService } from './DocumentScopeService';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { isSharedDocumentKey } from './ports/DocumentShare';
import type { SharedProcessDocuments } from './SharedProcessDocuments';
import type { DocumentStorage } from './ports/DocumentStorage';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

export interface DownloadProcessDocumentInput {
  documentId: string;
  draftToken: string | null;
  actor: DocumentActor;
  operation?: 'read' | 'download';
}

export class DownloadProcessDocument {
  constructor(
    private readonly scopeService: DocumentScopeService,
    private readonly storage: DocumentStorage,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  async execute(input: DownloadProcessDocumentInput) {
    let document = await this.scopeService.requireDocument(input.documentId);
    const scope = await this.scopeService.resolveForDocument(
      document,
      input.draftToken,
      input.operation ?? 'download',
      input.actor,
    );
    if (this.shared?.supports(scope) && !isSharedDocumentKey(document.storageKey)) {
      const { files } = await this.shared.refresh(scope, document.folderId, input.actor);
      const current = files.find(({ id }) => id === input.documentId);
      if (!current) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Документ в сетевой папке не найден.');
      document = current;
    }
    if (isSharedDocumentKey(document.storageKey)) {
      if (!this.shared) {
        throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Сетевая папка документов недоступна.');
      }
      const file = await this.shared.open(scope, document);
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
