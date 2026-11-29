/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { literal, Op, Utils, type FindOptions, type ModelStatic } from 'sequelize';
import type { Model } from '@nocobase/database';
import type { CollectionSearchPlan } from '../../../application/SearchCurrentCollection';
import type { SearchRelationAccess } from '../../../application/ports/CollectionSearchGateway';

const DOCUMENTS_COLLECTION = 'lc_collection_search_documents';
export const COLLECTION_SEARCH_OPERATOR = '$indexedCollectionSearch';

interface OperatorContext {
  db: Database;
  model: ModelStatic<Model>;
}

interface SqlQueryGenerator {
  quoteTable(tableName: unknown): string;
  quoteIdentifier(identifier: string): string;
  selectQuery(tableName: unknown, options: FindOptions, model: ModelStatic<Model>): string;
}

type ScopedSearchModel = ModelStatic<Model> & {
  _validateIncludedElements(options: FindOptions): FindOptions;
  _paranoidClause(model: ModelStatic<Model>, options: FindOptions): FindOptions;
};

function escapeLike(value: string): string {
  return value.replace(/[\\_%]/g, '\\$&');
}

function relatedKeysQuery(database: Database, generator: SqlQueryGenerator, access: SearchRelationAccess): string {
  const target = database.getCollection(access.targetCollectionName);
  const model = target?.model as ScopedSearchModel | undefined;
  const key = model?.rawAttributes[access.targetKey];
  if (!model || !key) throw new Error('Invalid search relation key.');
  const { where, include } = target.repository.buildQueryOptions({ filter: access.rowFilter, parseSort: false });
  let options: FindOptions = {
    attributes: [[key.field || access.targetKey, 'searchKey']],
    where,
    include,
    includeIgnoreAttributes: false,
  } as FindOptions;
  if (include?.length) options = model._validateIncludedElements(options);
  if (options.where && typeof options.where === 'object') {
    options.where = Utils.mapWhereFieldNames(options.where, model) as FindOptions['where'];
  }
  options = model._paranoidClause(model, options);
  return generator.selectQuery(model.getTableName(), options, model).replace(/;\s*$/, '');
}

export class NocoBaseIndexedSearchOperator {
  private readonly activePlans = new Map<symbol, CollectionSearchPlan>();

  constructor(private readonly searchDatabase: Database) {}

  async withFilter<T>(plan: CollectionSearchPlan, run: (filter: Record<string, symbol>) => Promise<T>): Promise<T> {
    // A symbol survives NocoBase's filter cloning and cannot arrive from an HTTP request.
    const token = Symbol();
    this.activePlans.set(token, plan);
    try {
      return await run({ [`${plan.keyFields[0]}.${COLLECTION_SEARCH_OPERATOR}`]: token });
    } finally {
      this.activePlans.delete(token);
    }
  }

  readonly operator = (rawValue: unknown, context?: Partial<OperatorContext>): Record<symbol, unknown> => {
    const value = typeof rawValue === 'symbol' ? this.activePlans.get(rawValue) : undefined;
    if (!value) {
      throw Object.assign(new Error('Недопустимый фильтр поиска'), { status: 400 });
    }
    if (!context?.db || !context.model)
      throw new Error('Indexed collection search requires a database and model context.');
    if (context.db.sequelize !== this.searchDatabase.sequelize || context.model.name !== value.collectionName) {
      throw new Error('Indexed collection search requires the source collection and search index to share PostgreSQL.');
    }
    const { db, model } = context;
    const documents = this.searchDatabase.getCollection(DOCUMENTS_COLLECTION);
    if (!documents) {
      throw new Error('Collection search documents are not available.');
    }

    const queryInterface = context.db.sequelize.getQueryInterface();
    const queryGenerator = queryInterface.queryGenerator as unknown as SqlQueryGenerator;
    const documentsTable = queryGenerator.quoteTable(documents.model.getTableName());
    const alias = queryGenerator.quoteIdentifier('collection_search_document');
    const dataSourceColumn = queryGenerator.quoteIdentifier(documents.getField('dataSourceKey').columnName());
    const collectionColumn = queryGenerator.quoteIdentifier(documents.getField('collectionName').columnName());
    const keyValuesColumn = queryGenerator.quoteIdentifier(documents.getField('keyValues').columnName());
    const fieldValuesColumn = queryGenerator.quoteIdentifier(documents.getField('fieldValues').columnName());
    const searchTextColumn = queryGenerator.quoteIdentifier(documents.getField('searchText').columnName());
    const escape = context.db.sequelize.escape.bind(context.db.sequelize);
    const pattern = `%${escapeLike(value.term)}%`;

    const keyConditions = value.keyFields.map((keyField) => {
      const attribute = model.rawAttributes[keyField];
      if (!attribute) {
        throw new Error(`Collection search key field "${keyField}" does not exist.`);
      }
      const sourceColumn = `${queryGenerator.quoteIdentifier(model.name)}.${queryGenerator.quoteIdentifier(
        attribute.field || keyField,
      )}`;
      return `${alias}.${keyValuesColumn} ->> ${escape(keyField)} = CAST(${sourceColumn} AS TEXT)`;
    });
    const relations = new Map(value.relationAccess.map((relation) => [relation.fieldName, relation]));
    const fieldConditions = value.searchableFieldNames.map((fieldName) => {
      const fieldValue = `${alias}.${fieldValuesColumn} -> ${escape(fieldName)}`;
      const relation = relations.get(fieldName);
      if (!relation) return `${fieldValue} ->> 'searchText' ILIKE ${escape(pattern)}`;
      const allowedKeys = relatedKeysQuery(db, queryGenerator, relation);
      return `EXISTS (
        SELECT 1 FROM jsonb_array_elements(${fieldValue} -> 'relatedValues') AS related_value(item)
        JOIN (${allowedKeys}) AS allowed_target ON CAST(allowed_target."searchKey" AS TEXT) = related_value.item ->> 'key'
        WHERE related_value.item ->> 'searchText' ILIKE ${escape(pattern)}
      )`;
    });

    return {
      [Op.and]: [
        literal(`EXISTS (
          SELECT 1
          FROM ${documentsTable} AS ${alias}
          WHERE ${alias}.${dataSourceColumn} = ${escape(value.dataSourceKey)}
            AND ${alias}.${collectionColumn} = ${escape(value.collectionName)}
            AND ${alias}.${searchTextColumn} ILIKE ${escape(pattern)}
            AND (${fieldConditions.join(' OR ')})
            AND ${keyConditions.join(' AND ')}
        )`),
      ],
    };
  };
}
