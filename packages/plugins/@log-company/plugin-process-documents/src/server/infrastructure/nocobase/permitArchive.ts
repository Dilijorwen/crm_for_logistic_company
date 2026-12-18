/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Model, MultipleRelationRepository } from '@nocobase/database';
import type PluginFileManager from '@nocobase/plugin-file-manager/server';
import { PERMIT_DOCUMENT_FOLDERS_META } from '../../../contracts/processDocuments';
import type { DriveListing, RecordListing } from '../../application/DocumentDrive';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { catalogAttachment, openCatalogAttachment } from './catalogAttachment';
import type { NocoBaseProcessDocumentAccess } from './NocoBaseProcessDocumentAccess';

function folders(file: Model) {
  const value: unknown = file.get('meta')?.[PERMIT_DOCUMENT_FOLDERS_META];
  return Array.isArray(value) &&
    value.length < 20 &&
    value.every(
      (part): part is string =>
        typeof part === 'string' && part.trim().length > 0 && part.length <= 200 && !part.includes('/'),
    )
    ? value
    : [];
}

export function permitArchive(
  db: Database,
  storage: Pick<PluginFileManager, 'getFileStream'>,
  access: NocoBaseProcessDocumentAccess,
): RecordListing {
  return async (id, actor) => {
    await access.assertAttachmentRead('permits', id, actor);
    const canDownload = await access.attachmentDownloadAllowed('permits', id, actor);
    const relation = db.getRepository<MultipleRelationRepository>('permit_documents.documents', id);
    const files: Model[] = await relation.find({
      fields: ['id', 'title', 'extname', 'filename', 'size', 'createdAt', 'updatedAt', 'meta'],
      sort: ['id'],
    });
    const root: DriveListing = { entries: [] };
    const directories = new Map<string, DriveListing>();
    for (const file of files) {
      const parts = folders(file);
      const item = catalogAttachment(file, id);
      let parent = root;
      const path: string[] = [];
      for (const name of parts) {
        path.push(name);
        const key = path.join('/');
        let child = directories.get(key);
        if (!child) {
          const listing: DriveListing = { entries: [] };
          parent.entries.push({ kind: 'folder', key: 'name:' + name, title: name, list: async () => listing });
          directories.set(key, listing);
          child = listing;
        }
        parent = child;
      }
      parent.entries.push({
        kind: 'file',
        id: 'attachment:' + item.id,
        attachmentOwnerId: id,
        title: item.title,
        size: item.file_size,
        modified: item.updatedAt ?? item.createdAt,
        canDownload,
        open: async () => {
          await access.assertAttachmentRead('permits', id, actor);
          await access.assertAttachmentSection('permits', id, 'download', actor);
          const [current]: Model[] = await relation.find({ filter: { id: item.id }, limit: 1 });
          if (!current || JSON.stringify(folders(current)) !== JSON.stringify(parts))
            throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Вложение перемещено или удалено.');
          return openCatalogAttachment(storage, current);
        },
      });
    }
    return root;
  };
}
