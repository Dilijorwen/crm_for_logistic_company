/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model } from '@nocobase/database';
import type PluginFileManager from '@nocobase/plugin-file-manager/server';
import type { AttachmentModel } from '@nocobase/plugin-file-manager/server';
import type { CatalogItem } from '../../../contracts/documentCatalog';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

function fileTitle(file: Model): string {
  const name = String(file.get('title') || file.get('filename') || 'Документ');
  const ext = String(file.get('extname') || '');
  return /^\.[a-z0-9]+$/i.test(ext) && !name.toLowerCase().endsWith(ext.toLowerCase()) ? name + ext : name;
}

export function catalogMetadata(record: Model): Pick<CatalogItem, 'author' | 'createdAt'> {
  const creator = record.get('createdBy') as Model | null;
  const author: unknown = creator?.get('nickname') || creator?.get('username');
  const date: unknown = record.get('createdAt');
  return {
    ...(typeof author === 'string' && { author }),
    ...(date instanceof Date ? { createdAt: date.toISOString() } : typeof date === 'string' && { createdAt: date }),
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

export async function openCatalogAttachment(storage: Pick<PluginFileManager, 'getFileStream'>, file: Model) {
  try {
    const record = file.get({ plain: true }) as AttachmentModel;
    const { stream } = await storage.getFileStream(record);
    return { filename: fileTitle(file), content: stream };
  } catch (error) {
    if (error instanceof Error && 'code' in error && ['ENOENT', 'not-found'].includes(String(error.code))) {
      throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Файл не найден в хранилище.');
    }
    throw new ProcessDocumentsError('ATTACHMENT_STORAGE_FAILED', 'Не удалось прочитать файл из хранилища.');
  }
}
