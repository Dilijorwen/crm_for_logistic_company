/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import { ACL } from '@nocobase/acl';
import type { Collection, Database, MigrationContext, Model } from '@nocobase/database';
import { createMockDatabase } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SearchCurrentCollection } from '../application/SearchCurrentCollection';
import collectionSearchDocuments from '../collections/collectionSearchDocuments';
import collectionSearchStates from '../collections/collectionSearchStates';
import { NocoBaseCollectionSearchGateway } from '../infrastructure/persistence/nocobase/NocoBaseCollectionSearchGateway';
import {
  describeCollection,
  NocoBaseSearchIndexRepository,
} from '../infrastructure/persistence/nocobase/NocoBaseSearchIndexRepository';
import {
  COLLECTION_SEARCH_OPERATOR,
  NocoBaseIndexedSearchOperator,
} from '../infrastructure/persistence/nocobase/NocoBaseIndexedSearchOperator';
import CreateCollectionSearchIndexMigration from '../migrations/20260728120000-create-collection-search-index';

const runPostgresIntegration =
  process.env.COLLECTION_SEARCH_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(runPostgresIntegration)('collection search PostgreSQL index', () => {
  let database: Database;
  let migration: CreateCollectionSearchIndexMigration;
  let sourceCollection: Collection;
  let relatedCollection: Collection;
  let indexRepository: NocoBaseSearchIndexRepository;
  let indexedSearch: NocoBaseIndexedSearchOperator;

  beforeAll(async () => {
    if (!process.env.DB_TEST_PREFIX?.startsWith('collection_search_test')) {
      throw new Error(
        'Collection search integration tests require an isolated DB_TEST_PREFIX beginning with collection_search_test.',
      );
    }
    database = await createMockDatabase();
    await database.clean({ drop: true });
    database.collection(collectionSearchDocuments);
    database.collection(collectionSearchStates);
    relatedCollection = database.collection({
      name: 'collection_search_related_records',
      titleField: 'title',
      fields: [
        { type: 'string', name: 'title' },
        { type: 'boolean', name: 'is_visible' },
      ],
    });
    sourceCollection = database.collection({
      name: 'collection_search_source_records',
      fields: [
        { type: 'string', name: 'title' },
        { type: 'string', name: 'reference' },
        {
          type: 'belongsToMany',
          name: 'related',
          target: relatedCollection.name,
          through: 'collection_search_source_related',
          foreignKey: 'source_id',
          otherKey: 'related_id',
        },
      ],
    });
    await database.sync();
    const context: MigrationContext = {
      db: database,
      queryInterface: database.sequelize.getQueryInterface(),
      sequelize: database.sequelize,
    };
    migration = new CreateCollectionSearchIndexMigration(context);
    await migration.up();
    indexedSearch = new NocoBaseIndexedSearchOperator(database);
    database.registerOperators({ [COLLECTION_SEARCH_OPERATOR]: indexedSearch.operator });
    indexRepository = new NocoBaseSearchIndexRepository({ db: database } as unknown as Plugin);
  });

  afterAll(async () => {
    if (migration) {
      await migration.down();
    }
    if (database) {
      await database.clean({ drop: true });
      await database.close();
    }
  });

  it('creates pg_trgm storage and keeps indexed records synchronized', async () => {
    const sourceRepository = database.getRepository(sourceCollection.name);
    const first = (await sourceRepository.create({
      values: { title: 'Customs declaration 628', reference: 'DT-2026-001' },
    })) as Model;
    await sourceRepository.create({
      values: { title: 'Unrelated record', reference: 'DT-2026-002' },
    });
    const descriptor = describeCollection(sourceCollection, 'main');
    if (!descriptor) {
      throw new Error('The integration test collection must be searchable.');
    }

    await indexRepository.ensureSynchronized(descriptor, database, sourceCollection);
    const searchRecords = async (term: string) =>
      indexedSearch.withFilter<Model[]>(
        {
          term,
          dataSourceKey: descriptor.dataSourceKey,
          collectionName: descriptor.collectionName,
          keyFields: descriptor.keyFields,
          searchableFieldNames: descriptor.searchableFields.map((field) => field.name),
          relationAccess: [],
        },
        (filter) => sourceRepository.find({ filter }),
      );

    const initialRecords = await searchRecords('DECLARATION 628');
    expect(initialRecords).toHaveLength(1);
    expect(String(initialRecords[0].get('id'))).toBe(String(first.get('id')));

    await sourceRepository.update({
      filterByTk: first.get('id'),
      values: { title: 'Released shipment', reference: 'DT-2026-999' },
    });
    const updated = (await sourceRepository.findOne({ filterByTk: first.get('id') })) as Model;
    await indexRepository.upsertSourceModel('main', sourceCollection, updated, {});

    await expect(searchRecords('declaration 628')).resolves.toHaveLength(0);
    await expect(searchRecords('released shipment')).resolves.toHaveLength(1);

    await indexRepository.removeSourceModel('main', sourceCollection, updated, {});
    await expect(searchRecords('released shipment')).resolves.toHaveLength(0);

    const [indexes] = (await database.sequelize.query(
      `select indexdef
       from pg_indexes
       where indexname = 'lc_collection_search_documents_search_text_trgm'`,
    )) as unknown as [Array<{ indexdef: string }>, unknown];
    expect(indexes[0]?.indexdef).toContain('USING gin');
    expect(indexes[0]?.indexdef).toContain('gin_trgm_ops');
  });

  it('matches only the visible related record even when multiple targets share the same source row', async () => {
    const visible = await relatedCollection.repository.create({
      values: { title: 'Allowed warehouse', is_visible: true },
    });
    const restricted = await relatedCollection.repository.create({
      values: { title: 'Restricted office', is_visible: false },
    });
    const source = await sourceCollection.repository.create({
      values: { title: 'Shipment', related: [visible.get('id'), restricted.get('id')] },
    });
    const descriptor = describeCollection(sourceCollection, 'main');
    if (!descriptor) throw new Error('The test collection must be searchable.');
    await indexRepository.ensureSynchronized(descriptor, database, sourceCollection);
    await indexRepository.upsertSourceModel('main', sourceCollection, source, {});
    const acl = new ACL();
    acl.setAvailableAction('view', { type: 'old-data', aliases: ['list'] });
    acl.define({
      role: 'search_reader',
      actions: {
        [`${relatedCollection.name}:view`]: {
          fields: ['title'],
          filter: { is_visible: true },
        },
      },
    });
    acl.define({
      role: 'search_title_denied',
      actions: { [`${relatedCollection.name}:view`]: { fields: ['is_visible'] } },
    });
    const query = (role: string) =>
      new SearchCurrentCollection(
        new NocoBaseCollectionSearchGateway(
          {
            db: database,
            state: { currentRoles: [role] },
            getCurrentRepository: () => sourceCollection.repository,
          } as unknown as Context,
          { name: 'main', acl, collectionManager: { db: database } },
          indexRepository,
        ),
      );
    const search = async (term: string) => {
      const plan = await query('search_reader').execute({ term, permittedFieldNames: ['related'] });
      return indexedSearch.withFilter<Model[]>(plan, (filter) => sourceCollection.repository.find({ filter }));
    };
    const matches = await search('warehouse');
    expect(matches.map((record) => String(record.get('id')))).toEqual([String(source.get('id'))]);
    await expect(search('office')).resolves.toEqual([]);
    await expect(
      query('search_title_denied').execute({
        term: 'warehouse',
        permittedFieldNames: ['related'],
      }),
    ).rejects.toMatchObject({ code: 'NO_SEARCHABLE_FIELDS' });
  });
});
