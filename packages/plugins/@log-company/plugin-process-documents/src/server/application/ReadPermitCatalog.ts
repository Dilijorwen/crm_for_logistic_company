/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CatalogFolder, CatalogItem } from '../../contracts/documentCatalog';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

export interface PermitCatalogReader {
  folders(companyId: string): Promise<CatalogFolder[]>;
  files(companyId: string, permitId: string): Promise<CatalogItem[]>;
  open(companyId: string, permitId: string, attachmentId: string): Promise<{ filename: string; content: unknown }>;
}

export class ReadPermitCatalog {
  constructor(
    private readonly reader: PermitCatalogReader,
    private readonly assertRead: (companyId: string, actor: DocumentActor) => Promise<void>,
  ) {}

  async folders(companyId: string, actor: DocumentActor) {
    await this.assertRead(companyId, actor);
    return this.reader.folders(companyId);
  }

  async files(companyId: string, permitId: string, actor: DocumentActor) {
    await this.assertRead(companyId, actor);
    return this.reader.files(companyId, permitId);
  }

  async open(companyId: string, permitId: string, attachmentId: string, actor: DocumentActor) {
    await this.assertRead(companyId, actor);
    return this.reader.open(companyId, permitId, attachmentId);
  }
}
