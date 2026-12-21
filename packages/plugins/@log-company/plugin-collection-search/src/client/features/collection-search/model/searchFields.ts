/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { asRecord } from '../../../../shared/record';
import { isSearchableField, searchableScalarKind } from '../../../../shared/searchableFields';

export interface SearchFieldOption {
  key: string;
  title: string;
}

interface SearchFieldsCollection {
  getFields(): unknown[];
}

export function normalizedConfiguredFields(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return Array.from(new Set(value.filter((field): field is string => typeof field === 'string' && Boolean(field))));
}

export function sameConfiguredFields(left: string[] | undefined, right: string[] | undefined): boolean {
  if (!left || !right) {
    return left === right;
  }
  return left.length === right.length && left.every((field, index) => field === right[index]);
}

export function getConfigurableSearchFields(collection: unknown): SearchFieldOption[] {
  const candidate = collection as Partial<SearchFieldsCollection> | null | undefined;
  if (typeof candidate?.getFields !== 'function') {
    return [];
  }
  return candidate
    .getFields()
    .map(asRecord)
    .filter((field) => {
      const options = asRecord(field.options ?? field);
      if (typeof field.name !== 'string' || !isSearchableField(options)) return false;
      if (typeof field.target !== 'string') return Boolean(searchableScalarKind(field.type, options));
      const targetCollection = asRecord(field.targetCollection);
      if (typeof asRecord(targetCollection.options).titleField !== 'string') return false;
      const titleField = asRecord(field.targetCollectionTitleField);
      return Boolean(searchableScalarKind(titleField.type, asRecord(titleField.options ?? titleField)));
    })
    .map((field) => {
      const uiSchema = asRecord(field.uiSchema);
      return {
        key: String(field.name),
        title: String(uiSchema.title || field.title || field.name),
      };
    });
}
