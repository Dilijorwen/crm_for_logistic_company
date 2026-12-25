/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  documentPatternKey,
  maxDocumentAccessChanges,
  type DocumentAccessChange,
  type DocumentAccessRule,
  type DocumentSection,
  type VedRuleTarget,
} from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { documentScopeLockKey, type DocumentScope } from '../domain/documents/DocumentScope';
import { folderPatternKey, standardFolderPatterns } from '../domain/documents/FolderPattern';
import type { DocumentScopeService } from './DocumentScopeService';
import type { DocumentActor, ProcessDocumentsRepository, TransactionContext } from './ports/ProcessDocumentsRepository';

interface DocumentRulesWriter {
  saveVed?(
    target: VedRuleTarget,
    rules: DocumentAccessRule[],
    expected: DocumentAccessRule[],
    transaction: TransactionContext,
  ): Promise<void>;
  saveSection(
    section: DocumentSection,
    companyId: string | null,
    rules: DocumentAccessRule[],
    expected: DocumentAccessRule[],
    transaction: TransactionContext,
  ): Promise<void>;
  savePattern(
    key: string,
    rules: DocumentAccessRule[],
    expected: DocumentAccessRule[],
    transaction: TransactionContext,
  ): Promise<void>;
}

// One order for all requests, independent of the order in which the user edited the table.
function changeKey(change: DocumentAccessChange): string {
  switch (change.kind) {
    case 'ved':
      return `0:ved:${change.target}`;
    case 'section':
      return `0:section:${change.section}:${change.companyId ?? 'all'}`;
    case 'pattern':
      return `1:pattern:${change.key}`;
    case 'folder':
      return `2:folder:${change.folderId}`;
  }
}

function inLockOrder<T>(targets: Map<string, T>): T[] {
  return [...targets]
    .sort(([first], [second]) => (first < second ? -1 : first > second ? 1 : 0))
    .map(([, value]) => value);
}

export class SaveDocumentAccessChanges {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopes: DocumentScopeService,
    private readonly rules: DocumentRulesWriter,
    private readonly assertCompany: (
      id: string,
      actor: DocumentActor,
      transaction: TransactionContext,
    ) => Promise<void>,
  ) {}

  async execute(changes: DocumentAccessChange[], actor: DocumentActor): Promise<void> {
    if (!actor.isRoot)
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Настройка доступа доступна администратору.');
    const ordered = new Map(changes.map((change) => [changeKey(change), change]));
    if (!changes.length || changes.length > maxDocumentAccessChanges || ordered.size !== changes.length) {
      throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Укажите непустой список изменений без повторов.');
    }
    const folders = new Map<string, DocumentScope>();
    const owners = new Map<string, DocumentScope>();
    for (const change of changes) {
      if (change.kind === 'section' || change.kind === 'ved') continue;
      if (change.kind === 'pattern' && change.folderId === undefined) {
        if (!standardFolderPatterns.some(({ owner, path }) => documentPatternKey(owner, path) === change.key)) {
          throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите существующую папку для этого правила.');
        }
        continue;
      }
      const id = String(change.folderId);
      if (folders.has(id)) continue;
      const folder = await this.scopes.requireFolderById(id);
      const scope = await this.scopes.resolveForFolder(folder, null, 'read', actor);
      folders.set(id, scope);
      owners.set(documentScopeLockKey(scope), scope);
    }
    await this.repository.withTransaction(async (transaction) => {
      for (const scope of inLockOrder(owners)) await this.repository.lockDocumentScope(scope, transaction);
      for (const change of inLockOrder(ordered)) {
        if (change.kind === 'ved') {
          if (!this.rules.saveVed)
            throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Настройка доступа недоступна.');
          await this.rules.saveVed(change.target, change.rules, change.expectedRules, transaction);
          continue;
        }
        if (change.kind === 'section') {
          const companyId = change.companyId == null ? null : String(change.companyId);
          if (companyId) await this.assertCompany(companyId, actor, transaction);
          await this.rules.saveSection(change.section, companyId, change.rules, change.expectedRules, transaction);
          continue;
        }
        if (change.kind === 'pattern' && change.folderId === undefined) {
          await this.rules.savePattern(change.key, change.rules, change.expectedRules, transaction);
          continue;
        }
        const id = String(change.folderId);
        const scope = folders.get(id);
        if (!scope) throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка не найдена.');
        if (change.kind === 'folder') {
          await this.scopes.requireFolder(id, scope, transaction);
          if (!this.repository.setFolderGrants)
            throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Настройка доступа недоступна.');
          await this.repository.setFolderGrants(id, change.grants, actor.userId, change.expectedGrants, transaction);
          continue;
        }
        const path = (await this.scopes.getBreadcrumbs(id, scope, transaction)).map(({ title }) => title);
        if (folderPatternKey(scope, path) !== change.key) {
          throw new ProcessDocumentsError(
            'DOCUMENT_ACCESS_CONFLICT',
            'Путь папки изменился. Откройте настройки заново.',
          );
        }
        await this.rules.savePattern(change.key, change.rules, change.expectedRules, transaction);
      }
    });
  }
}
