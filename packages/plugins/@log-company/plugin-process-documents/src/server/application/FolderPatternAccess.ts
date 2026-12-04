/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  documentRights,
  type DocumentAccessRule,
  type DocumentRight,
  type FolderAccessConstraint,
} from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import { allowsFolderOperation } from '../domain/documents/FolderAccess';
import { folderPatternKey } from '../domain/documents/FolderPattern';
import type { FolderPatternReader } from './ports/FolderPatternReader';
import type { DocumentActor, DocumentFolderRecord, TransactionContext } from './ports/ProcessDocumentsRepository';

export class FolderPatternAccess {
  constructor(private readonly reader?: FolderPatternReader) {}

  async read(scope: DocumentScope, paths: readonly string[][], transaction?: TransactionContext) {
    if (!this.reader || !paths.length) return new Map<string, DocumentAccessRule[]>();
    const keys = [...new Set(paths.map((path) => folderPatternKey(scope, path)))];
    return this.reader.readPatterns(keys, transaction);
  }

  async constraints(
    scope: DocumentScope,
    titles: readonly string[],
    transaction?: TransactionContext,
  ): Promise<Extract<FolderAccessConstraint, { type: 'folder' }>[]> {
    const paths = titles.map((_, index) => titles.slice(0, index + 1));
    const policies = await this.read(scope, paths, transaction);
    return paths.flatMap((path) => {
      const patternKey = folderPatternKey(scope, path);
      const rules = policies.get(patternKey);
      return rules?.length
        ? [{ type: 'folder', title: `Однотипные папки · ${path.join(' / ')}`, patternKey, grants: { rules } }]
        : [];
    });
  }

  async assertPath(
    scope: DocumentScope,
    path: readonly string[],
    operation: DocumentRight,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    const constraints = await this.constraints(scope, path, transaction);
    if (constraints.some(({ grants }) => !allowsFolderOperation(grants, operation, actor))) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к папке.');
    }
  }

  async assertRename(
    scope: DocumentScope,
    folderId: string,
    currentPath: string[],
    nextTitle: string,
    descendants: () => Promise<DocumentFolderRecord[]>,
    transaction: TransactionContext,
  ) {
    const nextPath = [...currentPath.slice(0, -1), nextTitle];
    if (folderPatternKey(scope, currentPath) === folderPatternKey(scope, nextPath)) return;
    const suffixes = new Map<string, string[]>([[folderId, []]]);
    for (const child of await descendants()) {
      const suffix = child.parentFolderId && suffixes.get(child.parentFolderId);
      if (!suffix) throw new ProcessDocumentsError('CROSS_SCOPE_FOLDER', 'Неверная структура папок.');
      suffixes.set(child.id, [...suffix, child.title]);
    }
    const paths = [...suffixes.values()].flatMap((suffix) => [
      [...currentPath, ...suffix],
      [...nextPath, ...suffix],
    ]);
    const policies = await this.read(scope, paths, transaction);
    // Переименование не должно позволять менять доступ к поддереву даже для других ролей.
    for (const rules of policies.values()) {
      if (rules.some(({ rights }) => documentRights.some((operation) => rights[operation] === false))) {
        throw new ProcessDocumentsError(
          'DOCUMENT_ACCESS_DENIED',
          'Переименование изменит общее правило доступа. Обратитесь к администратору.',
        );
      }
    }
  }
}
