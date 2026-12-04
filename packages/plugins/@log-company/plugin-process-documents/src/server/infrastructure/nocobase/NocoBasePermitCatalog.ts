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
import type { AttachmentModel } from '@nocobase/plugin-file-manager/server';
import { permitCatalogFolders } from '../../../contracts/catalogFolders';
import type { CatalogItem } from '../../../contracts/documentCatalog';
import type { PermitCatalogReader } from '../../application/ReadPermitCatalog';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

export async function readPermitCatalogFolders(database: Database, companyId: string) {
  if (!database.getCollection('permit_documents')) return [];
  const permits: Model[] = await database.getRepository('permit_documents').find({
    fields: ['id', 'status', 'internal_number', 'document_type'],
    filter: { company_id: companyId },
    sort: ['id'],
  });
  return permitCatalogFolders(permits.map((permit) => permit.get({ plain: true })));
}

function fileTitle(file: Model): string {
  const name = String(file.get('title') || file.get('filename') || 'Документ');
  const ext = String(file.get('extname') || '');
  return /^\.[a-z0-9]+$/i.test(ext) && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name;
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
        fields: ['id', 'title', 'extname', 'filename', 'size', 'createdAt'],
        appends: ['createdBy.nickname', 'createdBy.username'],
        sort: ['title', 'id'],
        transaction,
      });
      return files.map((file) => {
        const creator = file.get('createdBy') as Model | null;
        const author: unknown = creator?.get('nickname') || creator?.get('username');
        const date: unknown = file.get('createdAt');
        const size: unknown = file.get('size');
        return {
          id: String(file.get('id')),
          title: fileTitle(file),
          attachmentOwnerId: permitId,
          ...(typeof author === 'string' && { author }),
          ...(date instanceof Date
            ? { createdAt: date.toISOString() }
            : typeof date === 'string' && { createdAt: date }),
          ...(typeof size === 'number' && { file_size: size }),
        };
      });
    });
  }

  async open(companyId: string, permitId: string, attachmentId: string) {
    const file = await this.withPermit(companyId, permitId, async (relation, transaction) => {
      const files: Model[] = await relation.find({ filter: { id: attachmentId }, limit: 1, transaction });
      if (!files.length) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Вложение не найдено.');
      return files[0];
    });
    try {
      const record = file.get({ plain: true }) as AttachmentModel;
      const { stream } = await this.storage.getFileStream(record);
      return { filename: fileTitle(file), content: stream };
    } catch (error) {
      if (error instanceof Error && 'code' in error && ['ENOENT', 'not-found'].includes(String(error.code))) {
        throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Файл не найден в хранилище.');
      }
      throw new ProcessDocumentsError('ATTACHMENT_STORAGE_FAILED', 'Не удалось прочитать файл из хранилища.');
    }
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
