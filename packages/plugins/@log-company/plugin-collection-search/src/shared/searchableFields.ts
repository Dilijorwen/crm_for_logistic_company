/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type SearchableFieldKind = 'text' | 'number' | 'date' | 'boolean';

const kinds = new Map<string, SearchableFieldKind>([
  ...['string', 'text', 'uid', 'nanoid', 'uuid'].map((type) => [type, 'text'] as const),
  ...['integer', 'bigInt', 'float', 'double', 'real', 'decimal'].map((type) => [type, 'number'] as const),
  ...['date', 'dateOnly', 'datetime', 'datetimeTz', 'datetimeNoTz', 'time', 'unixTimestamp'].map(
    (type) => [type, 'date'] as const,
  ),
  ['boolean', 'boolean'],
]);
const excludedInterfaces = new Set(['attachment', 'file', 'password', 'sequence', 'snowflakeId', 'sort']);

export function isSearchableField(options: Record<string, unknown>): boolean {
  return !options.primaryKey && !options.isForeignKey && !excludedInterfaces.has(String(options.interface ?? ''));
}

export function searchableScalarKind(type: unknown, options: Record<string, unknown>): SearchableFieldKind | undefined {
  return typeof type === 'string' && isSearchableField(options) ? kinds.get(type) : undefined;
}
