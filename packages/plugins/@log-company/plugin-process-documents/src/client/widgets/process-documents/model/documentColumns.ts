/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DocumentFolderDto } from '../../../entities/process-document';

export type DocumentColumn = 'title' | 'date' | 'size' | 'person';
export interface DocumentColumns {
  date: 'createdAt' | 'updatedAt';
  person: 'author' | 'updatedByName';
  sort?: { column: DocumentColumn; descending: boolean };
}
export const defaultDocumentColumns: DocumentColumns = { date: 'updatedAt', person: 'author' };

const byName = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

function value(item: DocumentFolderDto, columns: DocumentColumns) {
  switch (columns.sort?.column) {
    case 'title':
      return item.title;
    case 'size':
      return item.file_size;
    case 'person':
      return item[columns.person]?.trim() || undefined;
    case 'date': {
      const raw = item[columns.date];
      const time = raw && Date.parse(raw);
      return typeof time === 'number' && Number.isFinite(time) ? time : undefined;
    }
  }
}

export function compareDocuments(a: DocumentFolderDto, b: DocumentFolderDto, columns: DocumentColumns) {
  const x = value(a, columns);
  const y = value(b, columns);
  // Пропуски остаются в конце при любом направлении сортировки.
  if (x == null || y == null) return Number(x == null) - Number(y == null);
  const order = typeof x === 'number' && typeof y === 'number' ? x - y : byName.compare(String(x), String(y));
  return columns.sort?.descending ? -order : order;
}
