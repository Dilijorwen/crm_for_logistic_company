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
import type { TransactionContext } from '../../application/ports/ProcessDocumentsRepository';
import { catalogAttachment, catalogAuthorFields, openCatalogAttachment } from './catalogAttachment';
import { permitCatalogFolders } from '../../../contracts/catalogFolders';
import type { CatalogItem } from '../../../contracts/documentCatalog';
import { permitSection, type PermitCatalogReader, type PermitSection } from '../../application/ReadPermitCatalog';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

export function permitWorkspaceFields(database: Database) {
  const collection = database.getCollection('permit_documents');
  return collection?.getField('workspace_section') ? ['status', 'workspace_section'] : ['status'];
}

export async function readPermitCatalogFolders(database: Database, companyId: string) {
  const collection = database.getCollection('permit_documents');
  if (!collection) return [];
  const fields = ['id', 'internal_number', 'document_type', 'title', ...permitWorkspaceFields(database)];
  const permits: Model[] = await database.getRepository('permit_documents').find({
    fields,
    filter: { company_id: companyId },
    sort: ['id'],
  });
  return permitCatalogFolders(
    permits.map((permit) => permit.get({ plain: true })),
    fields.includes('workspace_section'),
  );
}

export class NocoBasePermitCatalog implements PermitCatalogReader {
  constructor(
    private readonly database: Database,
    private readonly storage: Pick<PluginFileManager, 'getFileStream'> | 'metadata',
  ) {}

  folders(companyId: string) {
    return readPermitCatalogFolders(this.database, companyId);
  }

  files(companyId: string, permitId: string, section: PermitSection): Promise<CatalogItem[]> {
    return this.withPermit(companyId, permitId, section, async (relation, transaction) => {
      const files: Model[] = await relation.find({
        fields: ['id', 'title', 'extname', 'filename', 'size', 'createdAt', 'updatedAt'],
        appends: catalogAuthorFields(this.database, 'attachments'),
        sort: ['title', 'id'],
        transaction,
      });
      return files.map((file) => catalogAttachment(file, permitId));
    });
  }

  async open(
    companyId: string,
    permitId: string,
    attachmentId: string,
    section: PermitSection,
    tx?: TransactionContext,
  ) {
    const file = await this.withPermit(
      companyId,
      permitId,
      section,
      async (relation, transaction) => {
        const files: Model[] = await relation.find({ filter: { id: attachmentId }, limit: 1, transaction });
        if (!files.length) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Вложение не найдено.');
        return files[0];
      },
      tx,
    );
    return openCatalogAttachment(this.storage, file);
  }

  private async withPermit<T>(
    companyId: string,
    permitId: string,
    section: PermitSection,
    read: (relation: MultipleRelationRepository, transaction: Transaction) => Promise<T>,
    tx?: TransactionContext,
  ): Promise<T> {
    const load = async (transaction: Transaction) => {
      const owner = await this.database.getCollection('permit_documents')?.model.findOne({
        attributes: ['id', ...permitWorkspaceFields(this.database)],
        where: { id: permitId, company_id: companyId },
        transaction,
        lock: transaction.LOCK.SHARE,
      });
      if (!owner) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Разрешительный документ не найден в компании.');
      // Карточку могли переместить после проверки прав и до захвата блокировки.
      if (permitSection(owner.get('workspace_section'), owner.get('status')) !== section) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Папка документа изменилась. Обновите список.');
      }
      return read(
        this.database.getRepository<MultipleRelationRepository>('permit_documents.documents', permitId),
        transaction,
      );
    };
    return tx ? load(tx as Transaction) : this.database.sequelize.transaction(load);
  }
}
