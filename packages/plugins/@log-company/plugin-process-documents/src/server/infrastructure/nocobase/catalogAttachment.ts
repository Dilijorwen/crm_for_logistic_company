/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Database, Transaction } from '@nocobase/database';
import type PluginFileManager from '@nocobase/plugin-file-manager/server';
import type { AttachmentModel } from '@nocobase/plugin-file-manager/server';
import type { CatalogItem } from '../../../contracts/documentCatalog';
import type { TransactionContext } from '../../application/ports/ProcessDocumentsRepository';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

function fileTitle(file: Model): string {
  const name = String(file.get('title') || file.get('filename') || 'Документ');
  const ext = String(file.get('extname') || '');
  return /^\.[a-z0-9]+$/i.test(ext) && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name;
}

export function catalogAuthorFields(database: Database, collection: string): string[] {
  const source = database.getCollection(collection);
  return ['createdBy', 'updatedBy'].flatMap((field) =>
    source.getField(field) ? [`${field}.nickname`, `${field}.username`] : [],
  );
}

function actorName(record: Model, field: 'createdBy' | 'updatedBy') {
  const actor = record.get(field) as Model | null;
  const name: unknown = actor?.get('nickname') || actor?.get('username');
  return typeof name === 'string' ? name : undefined;
}

function timestamp(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' ? value : undefined;
}

export function catalogMetadata(
  record: Model,
): Pick<CatalogItem, 'author' | 'createdAt' | 'updatedByName' | 'updatedAt'> {
  return {
    author: actorName(record, 'createdBy'),
    createdAt: timestamp(record.get('createdAt')),
    updatedByName: actorName(record, 'updatedBy'),
    updatedAt: timestamp(record.get('updatedAt')),
  };
}

export function catalogAttachment(file: Model, ownerId: string): CatalogItem {
  const size: unknown = file.get('size');
  return {
    id: String(file.get('id')),
    title: fileTitle(file),
    attachmentOwnerId: ownerId,
    ...catalogMetadata(file),
    ...(typeof size === 'number' && { file_size: size }),
  };
}

export async function readRecordFile(
  database: Database,
  storage: Pick<PluginFileManager, 'getFileStream'> | 'metadata',
  collection: 'our_companies' | 'contracts' | 'permit_documents',
  recordId: string,
  attachmentId: string,
  tx?: TransactionContext,
) {
  const transaction = tx as Transaction | undefined;
  const owner = await database
    .getRepository(collection)
    .findOne({ filter: { id: recordId, 'documents.id': attachmentId }, fields: ['id'], transaction });
  const file =
    owner && (await database.getRepository('attachments').findOne({ filterByTk: attachmentId, transaction }));
  if (!file) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Вложение не найдено.');
  return openCatalogAttachment(storage, file);
}

export async function openCatalogAttachment(
  storage: Pick<PluginFileManager, 'getFileStream'> | 'metadata',
  file: Model,
) {
  try {
    if (storage === 'metadata') {
      const meta = catalogAttachment(file, '');
      const identity = JSON.stringify([
        file.get('id'),
        file.get('storageId'),
        file.get('path'),
        file.get('filename'),
        meta.createdAt,
      ]);
      return {
        filename: meta.title,
        content: { identity, size: meta.file_size },
        size: meta.file_size,
        modified: meta.updatedAt ?? meta.createdAt,
      };
    }
    const record = file.get({ plain: true }) as AttachmentModel;
    const { stream } = await storage.getFileStream(record);
    const meta = catalogAttachment(file, '');
    return { filename: meta.title, content: stream, size: meta.file_size, modified: meta.updatedAt ?? meta.createdAt };
  } catch (error) {
    if (error instanceof Error && 'code' in error && ['ENOENT', 'not-found'].includes(String(error.code))) {
      throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Файл не найден в хранилище.');
    }
    throw new ProcessDocumentsError('ATTACHMENT_STORAGE_FAILED', 'Не удалось прочитать файл из хранилища.');
  }
}
