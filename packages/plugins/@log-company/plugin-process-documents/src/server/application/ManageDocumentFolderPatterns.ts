/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { FolderPatternAccessResponse } from '../../contracts/processDocuments';
import type { FolderPatternReader } from './ports/FolderPatternReader';
import type { DocumentScopeService } from './DocumentScopeService';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import { folderPatternKey, folderPatternOwner } from '../domain/documents/FolderPattern';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';

export interface FolderPatternCatalog {
  preview(scope: DocumentScope, path: readonly string[]): Promise<{ matchCount: number; matches: string[] }>;
  companyRoots(): Promise<Array<{ id: string; title: string }>>;
}

const ownerLabels = {
  company: 'во всех компаниях',
  corporate: 'в учредительных документах всех компаний',
  permits: 'в разрешительных документах всех компаний',
  contract: 'во всех контрактах',
  shipment: 'во всех поставках',
  run: 'во всех рейсах',
  cargo: 'во всех заказах карго',
};

export class ManageDocumentFolderPatterns {
  constructor(
    private readonly scopes: DocumentScopeService,
    private readonly policy: FolderPatternReader,
    private readonly catalog: FolderPatternCatalog,
  ) {}

  async companyRoots(actor: DocumentActor) {
    this.assertAdministrator(actor);
    return this.catalog.companyRoots();
  }

  async get(folderId: string, actor: DocumentActor): Promise<FolderPatternAccessResponse> {
    this.assertAdministrator(actor);
    const folder = await this.scopes.requireFolderById(folderId);
    const scope = await this.scopes.resolveForFolder(folder, null, 'read', actor);
    const path = (await this.scopes.getBreadcrumbs(folderId, scope)).map(({ title }) => title);
    const key = folderPatternKey(scope, path);
    const [existing, preview, constraints] = await Promise.all([
      this.policy.readPatterns([key]),
      this.catalog.preview(scope, path),
      this.scopes.folderPatternConstraints(scope, path.slice(0, -1)),
    ]);
    return {
      key,
      ownerLabel: ownerLabels[folderPatternOwner(scope)],
      path,
      ...preview,
      rules: existing.get(key) ?? [],
      constraints,
    };
  }

  private assertAdministrator(actor: DocumentActor) {
    if (!actor.isRoot)
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Настройка доступа доступна администратору.');
  }
}
