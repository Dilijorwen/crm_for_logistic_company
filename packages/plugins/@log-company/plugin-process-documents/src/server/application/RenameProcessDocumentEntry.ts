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
import { assertRecordMatchesScope } from '../domain/documents/DocumentScope';
import { isDocumentNameSegment, renamedDocumentFileTitle } from '../domain/documents/DocumentName';
import { DocumentScopeService } from './DocumentScopeService';
import type { DocumentActor, ProcessDocumentsRepository } from './ports/ProcessDocumentsRepository';

export class RenameProcessDocumentEntry {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopes: DocumentScopeService,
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

    await this.repository.withTransaction(async (transaction) => {
      let existingTitle: string;
      let nextTitle = title;
      let siblingTitles: string[];
      if (input.kind === 'folder') {
        const target = await this.scopes.requireFolderById(input.id, transaction);
        const scope = await this.scopes.resolveForFolder(target, input.draftToken, 'rename', input.actor);
        await this.repository.lockDocumentScope(scope, transaction);
        const folder = await this.scopes.requireFolderById(input.id, transaction);
        assertRecordMatchesScope(folder, scope);
        await this.scopes.resolveForFolder(folder, input.draftToken, 'rename', input.actor);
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
      } else {
        const target = await this.scopes.requireDocument(input.id, transaction);
        const scope = await this.scopes.resolveForDocument(target, input.draftToken, 'rename', input.actor);
        await this.repository.lockDocumentScope(scope, transaction);
        const file = await this.scopes.requireDocument(input.id, transaction);
        assertRecordMatchesScope(file, scope);
        await this.scopes.resolveForDocument(file, input.draftToken, 'rename', input.actor);
        existingTitle = file.title;
        nextTitle = renamedDocumentFileTitle(title, file.originalFilename);
        siblingTitles = await this.repository.listDocumentTitles(scope, file.folderId, transaction);
      }

      if (existingTitle === nextTitle) return;
      if (siblingTitles.includes(nextTitle)) {
        throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'Такое имя уже используется в этой папке.');
      }
      await this.repository.renameEntry(input.kind, input.id, nextTitle, transaction);
    });
  }
}
