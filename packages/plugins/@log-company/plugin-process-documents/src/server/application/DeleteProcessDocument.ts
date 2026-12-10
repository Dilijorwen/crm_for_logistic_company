/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DocumentScopeService } from './DocumentScopeService';
import type { DocumentStorage } from './ports/DocumentStorage';
import { isSharedDocumentKey } from './ports/DocumentShare';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { assertRecordMatchesScope } from '../domain/documents/DocumentScope';
import type { DocumentActor, ProcessDocumentsRepository } from './ports/ProcessDocumentsRepository';
import type { SharedProcessDocuments } from './SharedProcessDocuments';

export interface DeleteProcessDocumentInput {
  documentId: string;
  draftToken: string | null;
  actor: DocumentActor;
}

export class DeleteProcessDocument {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopeService: DocumentScopeService,
    private readonly storage: DocumentStorage,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  async execute(input: DeleteProcessDocumentInput): Promise<void> {
    const document = await this.scopeService.requireDocument(input.documentId);
    const scope = await this.scopeService.resolveForDocument(document, input.draftToken, 'delete', input.actor);
    const shared = this.shared;
    if (shared?.supports(scope)) {
      await shared.edit(async (transaction, record) => {
        await this.repository.lockDocumentScope(scope, transaction);
        const current = await this.scopeService.requireDocument(input.documentId, transaction);
        assertRecordMatchesScope(current, scope);
        await this.scopeService.resolveForDocument(current, input.draftToken, 'delete', input.actor);
        if (isSharedDocumentKey(current.storageKey)) {
          record(await shared.removeFile(scope, current, transaction));
        } else {
          await this.storage.enqueueDeletion([current.storageKey], transaction);
        }
        await this.repository.deleteDocument(current.id, transaction);
      });
      return;
    }
    if (isSharedDocumentKey(document.storageKey)) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Удалите этот файл в сетевой папке.');
    }
    await this.repository.withTransaction(async (transaction) => {
      await this.repository.deleteDocument(document.id, transaction);
      await this.storage.enqueueDeletion([document.storageKey], transaction);
    });
  }
}
