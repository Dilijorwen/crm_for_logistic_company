/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, FilterParser, type Database } from '@nocobase/database';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import collectionSearchDocuments from '../../../../collections/collectionSearchDocuments';
import { COLLECTION_SEARCH_OPERATOR, NocoBaseIndexedSearchOperator } from '../NocoBaseIndexedSearchOperator';

describe('NocoBaseIndexedSearchOperator', () => {
  let database: Database;
  let indexedSearch: NocoBaseIndexedSearchOperator;

  beforeEach(async () => {
    database = await createMockDatabase();
    database.collection(collectionSearchDocuments);
    database.collection({
      name: 'indexed_search_test_records',
      fields: [{ type: 'string', name: 'title' }],
    });
    indexedSearch = new NocoBaseIndexedSearchOperator(database);
    database.registerOperators({ [COLLECTION_SEARCH_OPERATOR]: indexedSearch.operator });
  });

  afterEach(async () => {
    await database.close();
  });

  it('accepts a server-issued filter across native filter parsing and expires it after the query', async () => {
    const collection = database.getCollection('indexed_search_test_records');
    const plan = {
      term: '762',
      dataSourceKey: 'main',
      collectionName: collection.name,
      keyFields: ['id'],
      searchableFieldNames: ['title'],
      relationAccess: [],
    };
    const filter = await indexedSearch.withFilter(plan, async (issuedFilter) => {
      const parser = new FilterParser({ $and: [{ title: 'fixture' }, issuedFilter] }, { collection });
      const { queryGenerator } = database.sequelize.getQueryInterface();
      if (
        !queryGenerator ||
        typeof queryGenerator !== 'object' ||
        !('selectQuery' in queryGenerator) ||
        typeof queryGenerator.selectQuery !== 'function'
      ) {
        throw new Error('В текущем диалекте нет генератора SELECT.');
      }
      const query = queryGenerator.selectQuery(
        collection.model.getTableName(),
        parser.toSequelizeParams(),
        collection.model,
      );
      expect(query).toContain('EXISTS');
      expect(query).toContain('lc_collection_search_documents');
      expect(query).toContain('ILIKE');
      expect(query).not.toContain(' IN (');
      expect(query).not.toMatch(/"id"\s*=\s*EXISTS/);
      return issuedFilter;
    });
    expect(() => new FilterParser(filter, { collection }).toSequelizeParams()).toThrow('Недопустимый фильтр поиска');
  });
});
