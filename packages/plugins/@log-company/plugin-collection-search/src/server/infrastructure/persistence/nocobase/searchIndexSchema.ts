/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type { Collection, Field } from '@nocobase/database';
import { isSearchableField, searchableScalarKind } from '../../../../shared/searchableFields';
import { asRecord } from '../../../../shared/record';
import type {
  CollectionSearchDescriptor,
  SearchRelationDescriptor,
} from '../../../application/ports/CollectionSearchGateway';

const INDEX_SCHEMA_VERSION = 4;

export function schemaSignature(descriptor: CollectionSearchDescriptor): string {
  const payload = {
    indexSchemaVersion: INDEX_SCHEMA_VERSION,
    keyFields: descriptor.keyFields,
    titleField: descriptor.titleField,
    fields: descriptor.searchableFields.map((field) => ({
      name: field.name,
      kind: field.kind,
      path: field.path,
      relatedKey: field.relatedKey,
      enum: field.enum,
    })),
    relations: descriptor.relations,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function sourceProjection(descriptor: CollectionSearchDescriptor) {
  const fields = new Set(descriptor.keyFields);
  for (const field of descriptor.searchableFields) {
    if (!field.path || field.path.length === 1) fields.add(field.name);
  }
  if (descriptor.titleField) fields.add(descriptor.titleField);
  return { fields: [...fields], appends: descriptor.relations.map(({ fieldName }) => fieldName) };
}

function enumItems(options: Record<string, unknown>) {
  const uiSchema = asRecord(options.uiSchema);
  const values = uiSchema.enum;
  if (!Array.isArray(values)) {
    return undefined;
  }
  return values
    .map((item) => {
      const option = asRecord(item);
      const value = option.value;
      if (value === undefined || (typeof value === 'object' && value !== null)) {
        return null;
      }
      return {
        value: (value ?? null) as string | number | boolean | null,
        label: String(option.label ?? value ?? ''),
      };
    })
    .filter((item): item is { value: string | number | boolean | null; label: string } => Boolean(item));
}

function searchableField(field: Field) {
  const options = asRecord(field.options);
  const kind = searchableScalarKind(field.type, options);
  if (!kind || field.isRelationField()) {
    return null;
  }
  const uiSchema = asRecord(options.uiSchema);
  return {
    name: field.name,
    title: String(uiSchema.title || field.name),
    kind,
    enum: enumItems(options),
  };
}

function relationDescriptor(
  collection: Collection,
  field: Field,
): {
  field: NonNullable<ReturnType<typeof searchableField>> & { path: string[]; relatedKey: string };
  relation: SearchRelationDescriptor;
} | null {
  if (!field.isRelationField()) {
    return null;
  }
  const options = asRecord(field.options);
  if (!isSearchableField(options)) {
    return null;
  }
  const targetCollectionName = typeof options.target === 'string' ? options.target : undefined;
  if (!targetCollectionName || !collection.db) {
    return null;
  }
  const targetCollection = collection.db.getCollection(targetCollectionName);
  const targetOptions = asRecord(targetCollection?.options);
  const titleFieldName = typeof targetOptions.titleField === 'string' ? targetOptions.titleField : undefined;
  const titleField = titleFieldName ? targetCollection?.getField(titleFieldName) : undefined;
  if (!targetCollection || !titleField || titleField.isRelationField()) {
    return null;
  }
  const titleFieldOptions = asRecord(titleField.options);
  const kind = searchableScalarKind(titleField.type, titleFieldOptions);
  if (!kind) {
    return null;
  }
  const collectionTargetKey = Array.isArray(collection.filterTargetKey)
    ? collection.filterTargetKey[0]
    : collection.filterTargetKey;
  const relatedTargetKey = Array.isArray(targetCollection.filterTargetKey)
    ? targetCollection.filterTargetKey[0]
    : targetCollection.filterTargetKey;
  const sourceKey = typeof options.sourceKey === 'string' ? options.sourceKey : collectionTargetKey;
  const targetKey = typeof options.targetKey === 'string' ? options.targetKey : relatedTargetKey;
  if (!sourceKey || !targetKey) {
    return null;
  }
  const uiSchema = asRecord(options.uiSchema);
  const throughCollectionName = typeof options.through === 'string' ? options.through : undefined;
  const throughSourceKey = typeof options.foreignKey === 'string' ? options.foreignKey : undefined;
  return {
    field: {
      name: field.name,
      title: String(uiSchema.title || field.name),
      kind,
      path: [field.name, titleFieldName],
      relatedKey: targetKey,
      enum: enumItems(titleFieldOptions),
    },
    relation: {
      fieldName: field.name,
      targetCollectionName,
      targetKey,
      sourceKey,
      associationType: field.type,
      throughCollectionName,
      throughSourceKey,
    },
  };
}

export function describeCollection(collection: Collection, dataSourceKey: string): CollectionSearchDescriptor | null {
  const keyFields = Array.isArray(collection.filterTargetKey)
    ? collection.filterTargetKey
    : collection.filterTargetKey
      ? [collection.filterTargetKey]
      : [];
  if (!keyFields.length) {
    return null;
  }
  const fields = collection.getFields();
  const scalarFields = fields
    .map(searchableField)
    .filter((field): field is NonNullable<ReturnType<typeof searchableField>> => Boolean(field));
  const relationFields = fields
    .map((field) => relationDescriptor(collection, field))
    .filter((item): item is NonNullable<ReturnType<typeof relationDescriptor>> => Boolean(item));
  const options = asRecord(collection.options);
  return {
    dataSourceKey,
    collectionName: collection.name,
    collectionTitle: String(options.title || collection.name),
    keyFields,
    titleField: typeof options.titleField === 'string' ? options.titleField : undefined,
    searchableFields: [...scalarFields, ...relationFields.map((item) => item.field)],
    relations: relationFields.map((item) => item.relation),
  };
}
