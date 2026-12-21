/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { BelongsToManyRepository, createMockDatabase, type Database, type Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import collectionSearchDocuments from '../collections/collectionSearchDocuments';
import collectionSearchStates from '../collections/collectionSearchStates';
import {
  describeCollection,
  NocoBaseSearchIndexRepository,
} from '../infrastructure/persistence/nocobase/NocoBaseSearchIndexRepository';
import { CollectionSearchIndexSubscriber } from '../interfaces/hooks/CollectionSearchIndexSubscriber';

describe('collection search relation indexing', () => {
  let database: Database;

  beforeEach(async () => {
    database = await createMockDatabase();
    database.collection(collectionSearchDocuments);
    database.collection(collectionSearchStates);
    database.collection({
      name: 'search_test_vehicles',
      titleField: 'registration_number',
      fields: [{ type: 'string', name: 'registration_number' }],
    });
    database.collection({
      name: 'search_test_users',
      titleField: 'nickname',
      fields: [{ type: 'string', name: 'nickname' }],
    });
    database.collection({
      name: 'search_test_runs',
      titleField: 'run_number',
      fields: [
        { type: 'integer', name: 'run_number' },
        { type: 'bigInt', name: 'vehicle_id', isForeignKey: true },
        {
          type: 'belongsTo',
          name: 'vehicle',
          target: 'search_test_vehicles',
          foreignKey: 'vehicle_id',
          targetKey: 'id',
          sourceKey: 'id',
          hidden: true,
          uiSchema: { title: 'Машина' },
        },
        {
          type: 'belongsToMany',
          name: 'managers',
          target: 'search_test_users',
          through: 'search_test_run_managers',
          sourceKey: 'id',
          targetKey: 'id',
          foreignKey: 'run_id',
          otherKey: 'user_id',
          uiSchema: { title: 'Менеджеры' },
        },
      ],
    });
    await database.sync();
  });

  afterEach(async () => {
    await database.clean({ drop: true });
    await database.close();
  });

  async function indexRuns() {
    const collection = database.getCollection('search_test_runs');
    const descriptor = describeCollection(collection, 'main');
    if (!descriptor) {
      throw new Error('The test collection must be searchable.');
    }
    const repository = new NocoBaseSearchIndexRepository({ db: database } as unknown as Plugin);
    new CollectionSearchIndexSubscriber({ name: 'main', collectionManager: { db: database } }, repository).register();
    await repository.ensureSynchronized(descriptor, database, collection);
    return collection;
  }

  it('indexes source records inserted in bulk after the collection index is ready', async () => {
    const collection = await indexRuns();

    await collection.model.bulkCreate([{ run_number: 627 }, { run_number: 628 }]);

    const documents = database.getRepository('lc_collection_search_documents');
    await expect(
      documents.find({ filter: { collectionName: collection.name, 'searchText.$includes': '628' } }),
    ).resolves.toHaveLength(1);
  });

  it('updates and removes only matching source documents across bulk operations', async () => {
    const runs = await indexRuns();
    const first = await runs.repository.create({ values: { run_number: 641 } });
    const second = await runs.repository.create({ values: { run_number: 642 } });
    const other = await runs.repository.create({ values: { run_number: 643 } });
    const where = { id: [first.get('id'), second.get('id')] };
    const documents = database.getRepository('lc_collection_search_documents');
    const indexed = () => documents.find({ filter: { collectionName: runs.name } });
    await expect(indexed()).resolves.toHaveLength(3);

    await runs.model.update({ run_number: 644 }, { where });
    const changed = await documents.find({ filter: { collectionName: runs.name, 'searchText.$includes': '644' } });
    expect(changed.map((document: Model) => document.get('keyValues'))).toEqual(
      expect.arrayContaining([{ id: first.get('id') }, { id: second.get('id') }]),
    );
    expect(changed).toHaveLength(2);

    await runs.model.destroy({ where, individualHooks: true });
    const remaining = await indexed();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].get('keyValues')).toEqual({ id: other.get('id') });
    expect(remaining[0].get('searchText')).toContain('643');
  });

  it.each([
    { hooks: true, individualHooks: false },
    { hooks: true, individualHooks: true },
    { hooks: false, individualHooks: true },
  ])(
    'refreshes all linked rows after bulk deletion (hooks: $hooks, individualHooks: $individualHooks)',
    async ({ hooks, individualHooks }) => {
      const vehicles = database.getCollection('search_test_vehicles');
      const first = await vehicles.repository.create({ values: { registration_number: 'TRUCK-10' } });
      const second = await vehicles.repository.create({ values: { registration_number: 'TRUCK-11' } });
      const remaining = await vehicles.repository.create({ values: { registration_number: 'TRUCK-12' } });
      const runs = database.getCollection('search_test_runs');
      for (const [index, vehicle] of [first, second, remaining].entries()) {
        await runs.repository.create({ values: { run_number: index + 10, vehicle_id: vehicle.get('id') } });
      }
      await indexRuns();
      const matching = () =>
        database.getRepository('lc_collection_search_documents').find({
          filter: { collectionName: runs.name, 'searchText.$includes': 'truck-' },
        });
      await expect(matching()).resolves.toHaveLength(3);
      const find = vi.spyOn(runs.repository, 'find');
      try {
        await vehicles.model.destroy({ where: { id: [first.get('id'), second.get('id')] }, hooks, individualHooks });
        const documents = await matching();
        expect(documents).toHaveLength(1);
        expect(documents[0].get('searchText')).toContain('TRUCK-12');
        const queries = find.mock.calls.filter(([options]) => options?.filter && 'vehicle.id' in options.filter);
        if (hooks) expect(queries).toHaveLength(1);
      } finally {
        find.mockRestore();
      }
    },
  );

  it.each([true, false])(
    'refreshes previous owners and the new owner after moving links in bulk (hooks: %s)',
    async (hooks) => {
      const runs = database.getCollection('search_test_runs');
      const managers = database.getCollection('search_test_users');
      const first = await runs.repository.create({ values: { run_number: 31 } });
      const second = await runs.repository.create({ values: { run_number: 32 } });
      const target = await runs.repository.create({ values: { run_number: 33 } });
      for (const [run, nickname] of [
        [first, 'Анна'],
        [second, 'Ирина'],
      ] as const) {
        const manager = await managers.repository.create({ values: { nickname } });
        await new BelongsToManyRepository(runs, 'managers', run.get('id')).add(manager.get('id'));
      }
      await indexRuns();
      const owners = async (term: string) => {
        const documents = await database.getRepository('lc_collection_search_documents').find({
          filter: { collectionName: runs.name, 'searchText.$includes': term },
        });
        return documents.map((document: Model) => document.get('keyValues'));
      };
      await expect(owners('Анна')).resolves.toEqual([{ id: first.get('id') }]);
      await expect(owners('Ирина')).resolves.toEqual([{ id: second.get('id') }]);

      await database
        .getCollection('search_test_run_managers')
        .model.update(
          { run_id: target.get('id') },
          { where: { run_id: [first.get('id'), second.get('id')] }, hooks, individualHooks: true },
        );
      await expect(owners('Анна')).resolves.toEqual([{ id: target.get('id') }]);
      await expect(owners('Ирина')).resolves.toEqual([{ id: target.get('id') }]);
    },
  );

  it('does not read entire records when deleting index documents or rows without indexed dependents', async () => {
    const collection = await indexRuns();
    const unrelated = database.collection({
      name: 'search_test_unrelated',
      fields: [{ type: 'string', name: 'note' }],
    });
    await unrelated.sync();
    const note = await unrelated.repository.create({ values: { note: 'No indexed dependents' } });
    await collection.repository.create({ values: { run_number: 629 } });
    const documents = database.getCollection('lc_collection_search_documents').model;
    const findDocuments = vi.spyOn(documents, 'findAll');
    const findUnrelated = vi.spyOn(unrelated.model, 'findAll');

    try {
      await expect(unrelated.model.destroy({ where: { id: note.get('id') } })).resolves.toBe(1);
      await expect(documents.destroy({ where: { collectionName: collection.name } })).resolves.toBe(1);
      expect(findUnrelated).not.toHaveBeenCalled();
      expect(findDocuments).not.toHaveBeenCalled();
    } finally {
      findDocuments.mockRestore();
      findUnrelated.mockRestore();
    }
  });

  it('indexes a related title field and refreshes source documents when the target changes', async () => {
    const vehicleRepository = database.getRepository('search_test_vehicles');
    const runRepository = database.getRepository('search_test_runs');
    const vehicle = (await vehicleRepository.create({ values: { registration_number: 'P762MH' } })) as Model;
    const run = (await runRepository.create({ values: { run_number: 15, vehicle_id: vehicle.get('id') } })) as Model;
    const runCollection = database.getCollection('search_test_runs');
    const descriptor = describeCollection(runCollection, 'main');
    if (!descriptor) {
      throw new Error('The relation search descriptor was not created.');
    }
    const plugin = {
      db: database,
      app: {
        dataSourceManager: {
          get: () => ({ collectionManager: { db: database } }),
        },
      },
    } as unknown as Plugin;
    const repository = new NocoBaseSearchIndexRepository(plugin);
    const findIndexedDocuments = async (term: string) =>
      database.getRepository('lc_collection_search_documents').find({
        filter: {
          dataSourceKey: 'main',
          collectionName: runCollection.name,
          'searchText.$includes': term,
        },
      });

    await repository.ensureSynchronized(descriptor, database, runCollection);

    await expect(findIndexedDocuments('762')).resolves.toHaveLength(1);
    const repositoryAfterRestart = new NocoBaseSearchIndexRepository(plugin);
    await repositoryAfterRestart.loadReadyStates();
    await vehicleRepository.update({
      filterByTk: vehicle.get('id'),
      values: { registration_number: 'KOR-999' },
    });
    const updatedVehicle = (await vehicleRepository.findOne({ filterByTk: vehicle.get('id') })) as Model;
    await repositoryAfterRestart.refreshDependentsOfChangedModel(
      'main',
      database.getCollection('search_test_vehicles'),
      updatedVehicle,
      {},
    );

    await expect(findIndexedDocuments('762')).resolves.toHaveLength(0);
    await expect(findIndexedDocuments('kor-999')).resolves.toHaveLength(1);

    await repository.removeSourceModel('main', runCollection, run, {});
  });

  it('refreshes a source document when a many-to-many relation changes', async () => {
    const runCollection = database.getCollection('search_test_runs');
    const descriptor = describeCollection(runCollection, 'main');
    if (!descriptor) {
      throw new Error('The relation search descriptor was not created.');
    }
    const plugin = {
      db: database,
      app: {
        dataSourceManager: {
          get: () => ({ collectionManager: { db: database } }),
        },
      },
    } as unknown as Plugin;
    const repository = new NocoBaseSearchIndexRepository(plugin);
    new CollectionSearchIndexSubscriber({ name: 'main', collectionManager: { db: database } }, repository).register();

    const run = await database.getRepository('search_test_runs').create({ values: { run_number: 16 } });
    const manager = await database.getRepository('search_test_users').create({ values: { nickname: 'Анна' } });
    await repository.ensureSynchronized(descriptor, database, runCollection);
    const relationRepository = new BelongsToManyRepository(runCollection, 'managers', run.get('id'));
    const findIndexedDocuments = async (term: string) =>
      database.getRepository('lc_collection_search_documents').find({
        filter: {
          dataSourceKey: 'main',
          collectionName: runCollection.name,
          'searchText.$includes': term,
        },
      });

    await expect(findIndexedDocuments('Анна')).resolves.toHaveLength(0);
    await relationRepository.add(manager.get('id'));
    await expect(findIndexedDocuments('Анна')).resolves.toHaveLength(1);

    await relationRepository.remove(manager.get('id'));
    await expect(findIndexedDocuments('Анна')).resolves.toHaveLength(0);
  });
});
