/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Model } from '@nocobase/database';
import { asRecord } from '../../../../shared/record';
import type { CollectionSearchDescriptor, RecordKeyValues } from '../../../application/ports/CollectionSearchGateway';
import { buildSearchDocument } from '../../../domain/search/SearchDocument';

function rawModelValue(value: unknown): unknown {
  if (value instanceof Model) {
    return modelValues(value);
  }
  if (Array.isArray(value)) {
    return value.map(rawModelValue);
  }
  return value;
}

export function modelValues(model: Model): Record<string, unknown> {
  const values = asRecord(model.get());
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, rawModelValue(value)]));
}

export function serializeRecordKey(values: RecordKeyValues): string {
  return JSON.stringify(
    Object.keys(values)
      .sort()
      .reduce<RecordKeyValues>((result, key) => {
        result[key] = values[key];
        return result;
      }, {}),
  );
}

export function recordKeyValues(record: Record<string, unknown>, keyFields: string[]): RecordKeyValues | null {
  const values: RecordKeyValues = {};
  for (const field of keyFields) {
    const value = record[field];
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      return null;
    }
    values[field] = value;
  }
  return values;
}

export function documentValues(
  descriptor: CollectionSearchDescriptor,
  record: Record<string, unknown>,
): Record<string, unknown> | null {
  const keys = recordKeyValues(record, descriptor.keyFields);
  if (!keys) {
    return null;
  }
  const document = buildSearchDocument(record, descriptor.searchableFields);
  return {
    dataSourceKey: descriptor.dataSourceKey,
    collectionName: descriptor.collectionName,
    recordKey: serializeRecordKey(keys),
    keyValues: keys,
    fieldValues: document.values,
    searchText: document.searchText,
  };
}

export interface DependentSourceRecord {
  collectionName: string;
  keyValues: RecordKeyValues;
}

export function dependentRecordKey(record: DependentSourceRecord): string {
  return `${record.collectionName}:${serializeRecordKey(record.keyValues)}`;
}
