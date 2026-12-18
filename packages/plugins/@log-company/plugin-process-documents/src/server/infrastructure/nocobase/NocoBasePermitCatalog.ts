/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Model, MultipleRelationRepository, Transaction } from '@nocobase/database';
import type PluginFileManager from '@nocobase/plugin-file-manager/server';
import { catalogAttachment, openCatalogAttachment } from './catalogAttachment';
import { permitCatalogFolders } from '../../../contracts/catalogFolders';
import type { CatalogItem } from '../../../contracts/documentCatalog';
import type { PermitCatalogReader } from '../../application/ReadPermitCatalog';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

export async function readPermitCatalogFolders(database: Database, companyId: string) {
  const collection = database.getCollection('permit_documents');
  if (!collection) return [];
  const hasWorkspaceSection = Boolean(collection.getField('workspace_section'));
  const fields = ['id', 'status', 'internal_number', 'document_type', 'title'];
  if (hasWorkspaceSection) fields.push('workspace_section');
  const permits: Model[] = await database.getRepository('permit_documents').find({
    fields,
    filter: { company_id: companyId },
    sort: ['id'],
  });
  return permitCatalogFolders(
    permits.map((permit) => permit.get({ plain: true })),
    hasWorkspaceSection,
  );
}

export class NocoBasePermitCatalog implements PermitCatalogReader {
  constructor(
    private readonly database: Database,
    private readonly storage: Pick<PluginFileManager, 'getFileStream'>,
  ) {}

  folders(companyId: string) {
    return readPermitCatalogFolders(this.database, companyId);
  }

  files(companyId: string, permitId: string): Promise<CatalogItem[]> {
    return this.withPermit(companyId, permitId, async (relation, transaction) => {
      const files: Model[] = await relation.find({
        fields: ['id', 'title', 'extname', 'filename', 'size', 'createdAt', 'updatedAt'],
        appends: ['createdBy.nickname', 'createdBy.username'],
        sort: ['title', 'id'],
        transaction,
      });
      return files.map((file) => catalogAttachment(file, permitId));
    });
  }

  async open(companyId: string, permitId: string, attachmentId: string) {
    const file = await this.withPermit(companyId, permitId, async (relation, transaction) => {
      const files: Model[] = await relation.find({ filter: { id: attachmentId }, limit: 1, transaction });
      if (!files.length) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Вложение не найдено.');
      return files[0];
    });
    return openCatalogAttachment(this.storage, file);
  }

  private async withPermit<T>(
    companyId: string,
    permitId: string,
    read: (relation: MultipleRelationRepository, transaction: Transaction) => Promise<T>,
  ): Promise<T> {
    return this.database.sequelize.transaction(async (transaction) => {
      const owner = await this.database.getCollection('permit_documents')?.model.findOne({
        attributes: ['id'],
        where: { id: permitId, company_id: companyId },
        transaction,
        lock: transaction.LOCK.SHARE,
      });
      if (!owner) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Разрешительный документ не найден в компании.');
      return read(
        this.database.getRepository<MultipleRelationRepository>('permit_documents.documents', permitId),
        transaction,
      );
    });
  }
}
