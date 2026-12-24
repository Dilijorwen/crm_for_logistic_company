/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { calculateFolderDepth } from '../domain/documents/FolderHierarchy';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { assertRecordMatchesScope } from '../domain/documents/DocumentScope';
import type { DocumentDeletionVersions } from './DocumentDeletionVersions';
import { DocumentScopeService, type FormRemovalContext } from './DocumentScopeService';
import type { DocumentStorage } from './ports/DocumentStorage';
import { isSharedDocumentKey, type SharedEntryChange } from './ports/DocumentShare';
import type { DocumentActor, ProcessDocumentsRepository, TransactionContext } from './ports/ProcessDocumentsRepository';
import type { SharedProcessDocuments } from './SharedProcessDocuments';

export interface DeleteProcessDocumentFolderInput {
  folderId: string;
  draftToken: string | null;
  actor: DocumentActor;
  deletionVersion?: string;
}

export class DeleteProcessDocumentFolder {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopeService: DocumentScopeService,
    private readonly storage: DocumentStorage,
    private readonly versions: DocumentDeletionVersions,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  async execute(input: DeleteProcessDocumentFolderInput, form?: FormRemovalContext): Promise<void> {
    const folder = await this.scopeService.requireFolderById(input.folderId, form?.transaction);
    const scope = await this.scopeService.resolveForFolder(
      folder,
      input.draftToken,
      'delete',
      input.actor,
      form?.transaction,
    );
    const execute = async (transaction: TransactionContext, record?: (change: SharedEntryChange | null) => void) => {
      await this.repository.lockDocumentScope(scope, transaction);
      const current = await this.scopeService.requireFolderById(input.folderId, transaction);
      assertRecordMatchesScope(current, scope);
      await this.scopeService.resolveForFolder(current, input.draftToken, 'delete', input.actor, transaction);
      if (form) await this.scopeService.assertFormRemoval(form, scope, current.parentFolderId);
      const descendants = await this.scopeService.collectDescendants(folder.id, scope, transaction);
      for (const descendant of descendants) {
        await this.scopeService.assertFolderAccess(descendant.id, scope, 'delete', input.actor, transaction);
      }
      const affectedFolders = [current, ...descendants];
      const orderedFolders = affectedFolders.sort(
        (left, right) => calculateFolderDepth(right, affectedFolders) - calculateFolderDepth(left, affectedFolders),
      );
      const affectedDocuments = await this.repository.listDocumentsInFolders(
        scope,
        orderedFolders.map((item) => item.id),
        transaction,
      );
      const verify =
        form || input.deletionVersion !== undefined
          ? (shared: string | null) =>
              this.versions.assertCurrent(
                input.deletionVersion,
                this.versions.folder(affectedFolders, affectedDocuments, shared),
              )
          : undefined;
      if (this.shared?.supports(scope) && record) {
        record(
          await this.shared.removeFolder(
            scope,
            folder.id,
            orderedFolders.map(({ id }) => id),
            affectedDocuments,
            transaction,
            verify,
          ),
        );
        await this.shared.record(
          scope,
          input.actor,
          [
            ...affectedDocuments
              .filter((d) => isSharedDocumentKey(d.storageKey))
              .map(({ id, title }) => ({ kind: 'deleted' as const, target: 'file' as const, targetId: id, title })),
            ...orderedFolders.map(({ id, title }) => ({
              kind: 'deleted' as const,
              target: 'folder' as const,
              targetId: id,
              title,
            })),
          ],
          transaction,
        );
      } else {
        verify?.(null);
        if (affectedDocuments.some((document) => isSharedDocumentKey(document.storageKey))) {
          throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Папка содержит документы из сетевого хранилища.');
        }
      }
      for (const document of affectedDocuments) {
        await this.repository.deleteDocument(document.id, transaction);
      }
      for (const currentFolder of orderedFolders) {
        await this.repository.deleteFolder(currentFolder.id, transaction);
      }
      await this.storage.enqueueDeletion(
        affectedDocuments.map((document) => document.storageKey).filter((key) => !isSharedDocumentKey(key)),
        transaction,
      );
    };
    if (form) await execute(form.transaction, form.recordChange);
    else if (this.shared) await this.shared.edit(execute);
    else await this.repository.withTransaction(execute);
  }
}
