/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { normalizeSearchTerm } from '../domain/search/SearchDocument';
import { CollectionSearchError } from '../domain/search/SearchErrors';
import type { CollectionSearchGateway, SearchRelationAccess } from './ports/CollectionSearchGateway';

export interface CollectionSearchPlan {
  term: string;
  dataSourceKey: string;
  collectionName: string;
  keyFields: string[];
  searchableFieldNames: string[];
  relationAccess: SearchRelationAccess[];
}

export class SearchCurrentCollection {
  constructor(private readonly gateway: CollectionSearchGateway) {}

  async execute(input: {
    term: unknown;
    permittedFieldNames?: string[];
    excludedFieldNames?: string[];
    requestedFieldNames?: string[];
  }): Promise<CollectionSearchPlan> {
    const term = normalizeSearchTerm(input.term);
    const descriptor = await this.gateway.describeCurrentCollection();
    if (!descriptor) {
      throw new CollectionSearchError('COLLECTION_NOT_FOUND', 'Current collection was not found.');
    }

    const permittedFields = input.permittedFieldNames ? new Set(input.permittedFieldNames) : null;
    const excludedFields = new Set(input.excludedFieldNames);
    const requestedFields = input.requestedFieldNames ? new Set(input.requestedFieldNames) : null;
    const relations = new Map(descriptor.relations.map((relation) => [relation.fieldName, relation]));
    const searchableFieldNames: string[] = [];
    const relationAccess: SearchRelationAccess[] = [];
    for (const field of descriptor.searchableFields) {
      if (excludedFields.has(field.name) || (requestedFields && !requestedFields.has(field.name))) continue;
      const relation = relations.get(field.name);
      if (relation) {
        const titleField = field.path?.[1];
        if (
          !titleField ||
          excludedFields.has(`${field.name}.${titleField}`) ||
          (permittedFields && !permittedFields.has(field.name) && !permittedFields.has(`${field.name}.${titleField}`))
        ) {
          continue;
        }
        const access = await this.gateway.getRelationAccess(relation, titleField);
        if (!access) continue;
        relationAccess.push(access);
      } else if (permittedFields && !permittedFields.has(field.name)) {
        continue;
      }
      searchableFieldNames.push(field.name);
    }
    if (!searchableFieldNames.length) {
      throw new CollectionSearchError('NO_SEARCHABLE_FIELDS', 'Current collection has no searchable fields.');
    }

    await this.gateway.ensureIndex(descriptor);

    return {
      term,
      dataSourceKey: descriptor.dataSourceKey,
      collectionName: descriptor.collectionName,
      keyFields: descriptor.keyFields,
      searchableFieldNames,
      relationAccess,
    };
  }
}
