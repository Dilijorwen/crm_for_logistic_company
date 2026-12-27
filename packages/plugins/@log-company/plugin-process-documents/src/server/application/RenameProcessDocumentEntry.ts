/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { companyRequestFolderTypes, isCompanyRequestFolder } from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { assertRecordMatchesScope, type DocumentScope } from '../domain/documents/DocumentScope';
import { isDocumentNameSegment, renamedDocumentFileTitle } from '../domain/documents/DocumentName';
import { DocumentScopeService } from './DocumentScopeService';
import { isSharedDocumentKey, type SharedEntryChange } from './ports/DocumentShare';
import type { DocumentActor, ProcessDocumentsRepository, TransactionContext } from './ports/ProcessDocumentsRepository';
import type { SharedProcessDocuments } from './SharedProcessDocuments';

export class RenameProcessDocumentEntry {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopes: DocumentScopeService,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  async execute(input: {
    kind: 'folder' | 'file';
    id: string;
    title: string;
    draftToken: string | null;
    actor: DocumentActor;
  }): Promise<void> {
    const title = input.title.trim();
    if (!isDocumentNameSegment(title)) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_NAME', 'Укажите допустимое имя файла или папки.');
    }

    const execute = async (transaction: TransactionContext, record?: (change: SharedEntryChange | null) => void) => {
      let existingTitle: string;
      let nextTitle = title;
      let siblingTitles: string[];
      let shareTarget: { scope: DocumentScope; parentId: string | null } | undefined;
      if (input.kind === 'folder') {
        const target = await this.scopes.requireFolderById(input.id, transaction);
        const scope = await this.scopes.resolveForFolder(target, input.draftToken, 'rename', input.actor, transaction);
        await this.repository.lockDocumentScope(scope, transaction);
        const folder = await this.scopes.requireFolderById(input.id, transaction);
        assertRecordMatchesScope(folder, scope);
        await this.scopes.resolveForFolder(folder, input.draftToken, 'rename', input.actor, transaction);
        if (scope.mode === 'company' && scope.companyArea === 'company') {
          const parent = await this.scopes.requireFolder(folder.parentFolderId, scope, transaction);
          const isReserved = (name: string) =>
            !parent
              ? isCompanyRequestFolder(name)
              : parent.parentFolderId === null &&
                isCompanyRequestFolder(parent.title) &&
                Object.values(companyRequestFolderTypes).some((type) => type === name);
          if (isReserved(folder.title) || isReserved(title)) {
            throw new ProcessDocumentsError('INVALID_DOCUMENT_NAME', 'Эта папка используется CRM.');
          }
        }
        await this.scopes.assertFolderPatternRename(folder, scope, title, input.actor, transaction);
        existingTitle = folder.title;
        siblingTitles = await this.repository.listFolderTitles(scope, folder.parentFolderId, transaction);
        if (this.shared?.supports(scope)) shareTarget = { scope, parentId: folder.parentFolderId };
        else if (
          existingTitle !== nextTitle &&
          (await this.repository.hasSharedDocuments(scope, folder.id, transaction))
        ) {
          throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Папка с сетевыми документами недоступна.');
        }
      } else {
        const target = await this.scopes.requireDocument(input.id, transaction);
        const scope = await this.scopes.resolveForDocument(
          target,
          input.draftToken,
          'rename',
          input.actor,
          transaction,
        );
        await this.repository.lockDocumentScope(scope, transaction);
        const file = await this.scopes.requireDocument(input.id, transaction);
        assertRecordMatchesScope(file, scope);
        await this.scopes.resolveForDocument(file, input.draftToken, 'rename', input.actor, transaction);
        if (isSharedDocumentKey(file.storageKey)) {
          if (!this.shared) {
            throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Переименуйте этот файл в сетевой папке.');
          }
          shareTarget = { scope, parentId: file.folderId };
        }
        existingTitle = file.title;
        nextTitle = renamedDocumentFileTitle(title, file.originalFilename);
        siblingTitles = await this.repository.listDocumentTitles(scope, file.folderId, transaction);
      }

      if (existingTitle === nextTitle) return;
      if (
        siblingTitles.some((name) =>
          shareTarget ? name !== existingTitle && name.toLowerCase() === nextTitle.toLowerCase() : name === nextTitle,
        )
      ) {
        throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'Такое имя уже используется в этой папке.');
      }
      let updatedAt: Date | undefined;
      if (shareTarget && this.shared && record) {
        const change = await this.shared.rename(
          shareTarget.scope,
          shareTarget.parentId,
          existingTitle,
          nextTitle,
          input.kind,
          transaction,
        );
        if (
          !change &&
          input.kind === 'folder' &&
          (await this.repository.hasSharedDocuments(shareTarget.scope, input.id, transaction))
        ) {
          throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Папка с сетевыми документами недоступна.');
        }
        record(change);
        updatedAt = change?.updatedAt;
        await this.shared.record(
          shareTarget.scope,
          input.actor,
          [
            {
              kind: 'renamed',
              target: input.kind,
              targetId: input.id,
              title: existingTitle,
              nextTitle,
            },
          ],
          transaction,
        );
      }
      await this.repository.renameEntry(input.kind, input.id, nextTitle, input.actor.userId, transaction, updatedAt);
    };
    if (this.shared) await this.shared.edit(execute);
    else await this.repository.withTransaction(execute);
  }
}
