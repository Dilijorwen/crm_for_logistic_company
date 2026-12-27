/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DocumentDeletionVersions } from './DocumentDeletionVersions';
import { DocumentScopeService, type FormRemovalContext } from './DocumentScopeService';
import type { DocumentStorage } from './ports/DocumentStorage';
import { isSharedDocumentKey, type SharedEntryChange } from './ports/DocumentShare';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { assertRecordMatchesScope } from '../domain/documents/DocumentScope';
import type { DocumentActor, ProcessDocumentsRepository, TransactionContext } from './ports/ProcessDocumentsRepository';
import type { SharedProcessDocuments } from './SharedProcessDocuments';

export interface DeleteProcessDocumentInput {
  documentId: string;
  draftToken: string | null;
  actor: DocumentActor;
  deletionVersion?: string;
}

export class DeleteProcessDocument {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopeService: DocumentScopeService,
    private readonly storage: DocumentStorage,
    private readonly versions: DocumentDeletionVersions,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  async execute(input: DeleteProcessDocumentInput, form?: FormRemovalContext): Promise<void> {
    const document = await this.scopeService.requireDocument(input.documentId, form?.transaction);
    const scope = await this.scopeService.resolveForDocument(
      document,
      input.draftToken,
      'delete',
      input.actor,
      form?.transaction,
    );
    if (input.draftToken && scope.mode !== 'draft') {
      throw new ProcessDocumentsError('DRAFT_ACCESS_DENIED', 'Документ больше не относится к черновику.');
    }
    const execute = async (transaction: TransactionContext, record?: (change: SharedEntryChange | null) => void) => {
      await this.repository.lockDocumentScope(scope, transaction);
      const current = await this.scopeService.requireDocument(input.documentId, transaction);
      assertRecordMatchesScope(current, scope);
      await this.scopeService.resolveForDocument(current, input.draftToken, 'delete', input.actor, transaction);
      if (form) await this.scopeService.assertFormRemoval(form, scope, current.folderId);
      const checkVersion = Boolean(form) || input.deletionVersion !== undefined;
      const sharedFile = isSharedDocumentKey(current.storageKey);
      const target =
        sharedFile && checkVersion && this.shared
          ? { ...current, sharedIdentity: (await this.shared.fileVersion(scope, current, transaction)).identity }
          : current;
      if (checkVersion) this.versions.assertCurrent(input.deletionVersion, this.versions.file(target));
      if (sharedFile) {
        if (!this.shared || !record) {
          throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Удалите этот файл в сетевой папке.');
        }
        const change = await this.shared.removeFile(scope, target, transaction, checkVersion);
        if (!change)
          throw new ProcessDocumentsError(
            'DOCUMENT_ACCESS_CONFLICT',
            'Файл отсутствует. Обратитесь к администратору для проверки документов.',
          );
        record(change);
        await this.shared.record(
          scope,
          input.actor,
          [{ kind: 'deleted', target: 'file', targetId: current.id, title: current.title }],
          transaction,
        );
      }
      await this.repository.deleteDocument(current.id, transaction);
      if (!sharedFile) await this.storage.enqueueDeletion([current.storageKey], transaction);
    };
    if (form) await execute(form.transaction, form.recordChange);
    else if (this.shared?.supports(scope)) await this.shared.edit(execute);
    else await this.repository.withTransaction(execute);
  }
}
