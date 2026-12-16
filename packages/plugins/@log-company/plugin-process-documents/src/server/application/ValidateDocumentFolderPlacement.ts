/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { assertFolderChainHasNoCycle, assertFolderIsNotItsOwnParent } from '../domain/documents/FolderHierarchy';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import { DocumentScopeService } from './DocumentScopeService';
import type { TransactionContext } from './ports/ProcessDocumentsRepository';

export interface ValidateDocumentFolderPlacementInput {
  folderId: string | null;
  parentFolderId: string | null;
  scope: DocumentScope;
  transaction?: TransactionContext;
}

export class ValidateDocumentFolderPlacement {
  constructor(private readonly scopeService: DocumentScopeService) {}

  async execute(input: ValidateDocumentFolderPlacementInput): Promise<void> {
    assertFolderIsNotItsOwnParent(input.folderId, input.parentFolderId);
    if (!input.parentFolderId) {
      return;
    }

    const parentChain = [];
    let currentFolder = await this.scopeService.requireFolder(input.parentFolderId, input.scope, input.transaction);
    while (currentFolder) {
      parentChain.push(currentFolder);
      assertFolderChainHasNoCycle(input.folderId, parentChain);
      if (!currentFolder.parentFolderId) {
        break;
      }
      currentFolder = await this.scopeService.requireFolder(
        currentFolder.parentFolderId,
        input.scope,
        input.transaction,
      );
    }
  }
}
