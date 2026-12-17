/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CatalogFolder, CatalogItem } from '../../contracts/documentCatalog';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

export interface PermitCatalogReader {
  folders(companyId: string): Promise<CatalogFolder[]>;
  files(companyId: string, permitId: string): Promise<CatalogItem[]>;
  open(companyId: string, permitId: string, attachmentId: string): Promise<{ filename: string; content: unknown }>;
}

export class ReadPermitCatalog {
  constructor(
    private readonly reader: PermitCatalogReader,
    private readonly canDownload: (companyId: string, actor: DocumentActor) => Promise<boolean>,
    private readonly assertRead: (companyId: string, actor: DocumentActor) => Promise<void>,
  ) {}

  async folders(companyId: string, actor: DocumentActor) {
    await this.assertRead(companyId, actor);
    return this.reader.folders(companyId);
  }

  async files(companyId: string, permitId: string, actor: DocumentActor) {
    await this.assertRead(companyId, actor);
    const canDownload = await this.canDownload(companyId, actor);
    return (await this.reader.files(companyId, permitId)).map((item) => ({ ...item, canDownload }));
  }

  async open(
    companyId: string,
    permitId: string,
    attachmentId: string,
    actor: DocumentActor,
    operation: 'read' | 'download' = 'download',
  ) {
    await this.assertRead(companyId, actor);
    if (operation === 'download' && !(await this.canDownload(companyId, actor)))
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права скачивать разрешительные документы.');
    return this.reader.open(companyId, permitId, attachmentId);
  }
}
