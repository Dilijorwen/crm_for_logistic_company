/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import { maxArchiveDepth, type ArchiveDownloadRequest, type ArchiveTarget } from '../../../contracts/documentArchive';
import { PrepareDocumentArchive } from '../../application/PrepareDocumentArchive';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

export const archivePlan = new PrepareDocumentArchive((id) =>
  createHash('sha256').update(id).digest('base64url').slice(0, 22),
);

export function archiveTarget({ path, offset = 0, snapshot }: Record<string, unknown>): ArchiveTarget {
  if (
    !Array.isArray(path) ||
    !path.length ||
    path.length > maxArchiveDepth ||
    !path.every((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 2048) ||
    (snapshot !== undefined && !validKey(snapshot)) ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  ) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Выберите папку компании.');
  }
  return { path, offset, ...(validKey(snapshot) && { snapshot }) };
}

function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[a-zA-Z0-9_-]{22}$/.test(key);
}

export function archiveSelection(values: Record<string, unknown>): ArchiveDownloadRequest {
  const { selected, excluded = [], rootId } = values;
  if (
    !Array.isArray(selected) ||
    !selected.length ||
    !selected.every(validKey) ||
    !Array.isArray(excluded) ||
    !excluded.every(validKey) ||
    (rootId !== undefined && !validKey(rootId)) ||
    new Set([...selected, ...excluded]).size !== selected.length + excluded.length
  ) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Проверьте выбор файлов для скачивания.');
  }
  const { path, snapshot } = archiveTarget(values);
  return { path, snapshot, selected, excluded, rootId: validKey(rootId) ? rootId : undefined };
}
