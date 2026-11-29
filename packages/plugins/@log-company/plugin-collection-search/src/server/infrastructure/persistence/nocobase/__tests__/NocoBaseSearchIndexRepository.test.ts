/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Collection, Database, Field, Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import {
  describeCollection,
  NocoBaseSearchIndexRepository,
  serializeRecordKey,
} from '../NocoBaseSearchIndexRepository';

function field(name: string, type: string, options: Record<string, unknown> = {}, relation = false): Field {
  return {
    name,
    type,
    options,
    isRelationField: () => relation,
  } as unknown as Field;
}

describe('NocoBaseSearchIndexRepository metadata', () => {
  it('selects scalar fields and excludes IDs, foreign keys, passwords and relations', () => {
    const collection = {
      name: 'customs_processes',
      filterTargetKey: 'id',
      options: { title: 'Customs', titleField: 'title' },
      getFields: () => [
        field('id', 'bigInt', { primaryKey: true }),
        field('title', 'string', { uiSchema: { title: 'Title' } }),
        field('declaration_number', 'string', { uiSchema: { title: 'DT number' } }),
        field('created_at', 'date', { uiSchema: { title: 'Created at' } }),
        field('owner_id', 'bigInt', { isForeignKey: true }),
        field('sort', 'integer', { interface: 'sort' }),
        field('secret', 'string', { interface: 'password' }),
        field('owner', 'belongsTo', {}, true),
      ],
    } as unknown as Collection;

    const result = describeCollection(collection, 'main');

    expect(result?.searchableFields.map((item) => item.name)).toEqual(['title', 'declaration_number', 'created_at']);
    expect(result?.keyFields).toEqual(['id']);
  });

  it('serializes composite record keys deterministically', () => {
    expect(serializeRecordKey({ second: 2, first: 1 })).toBe('{"first":1,"second":2}');
  });

  it('includes relation title fields and excludes relations without a searchable title field', () => {
    const vehicleTitle = field('registration_number', 'string', { uiSchema: { title: 'Номер машины' } });
    const vehicleCollection = {
      name: 'vehicles',
      filterTargetKey: 'id',
      options: { titleField: 'registration_number' },
      getField: (name: string) => (name === 'registration_number' ? vehicleTitle : undefined),
    } as unknown as Collection;
    const sourceDatabase = {
      getCollection: (name: string) => (name === 'vehicles' ? vehicleCollection : undefined),
    } as unknown as Database;
    const collection = {
      name: 'transport_runs',
      db: sourceDatabase,
      filterTargetKey: 'id',
      options: { title: 'Рейсы', titleField: 'run_number' },
      getFields: () => [
        field('id', 'bigInt', { primaryKey: true }),
        field('run_number', 'integer'),
        field(
          'vehicle',
          'belongsTo',
          {
            target: 'vehicles',
            targetKey: 'id',
            sourceKey: 'id',
            uiSchema: { title: 'Машина' },
          },
          true,
        ),
      ],
    } as unknown as Collection;

    const result = describeCollection(collection, 'main');

    expect(result?.searchableFields).toContainEqual({
      name: 'vehicle',
      title: 'Машина',
      kind: 'text',
      path: ['vehicle', 'registration_number'],
      relatedKey: 'id',
      enum: undefined,
    });
    expect(result?.relations).toContainEqual(
      expect.objectContaining({ fieldName: 'vehicle', targetCollectionName: 'vehicles' }),
    );
  });

  it.each(['source', 'dependent'] as const)('waits for an active rebuild before applying %s updates', async (kind) => {
    let releaseBuild: (() => void) | undefined;
    let markBuildStarted: (() => void) | undefined;
    const buildStarted = new Promise<void>((resolve) => {
      markBuildStarted = resolve;
    });
    const buildBlocked = new Promise<void>((resolve) => {
      releaseBuild = resolve;
    });
    const documentUpsert = vi.fn(async () => undefined);
    const documentModel = {
      destroy: vi.fn(async () => undefined),
      bulkCreate: vi.fn(async () => undefined),
      upsert: documentUpsert,
    };
    const stateModel = {
      upsert: vi.fn(async () => undefined),
    };
    const pluginDatabase = {
      getRepository: vi.fn(() => ({ findOne: vi.fn(async () => null) })),
      getCollection: vi.fn((name: string) => ({
        model: name === 'lc_collection_search_documents' ? documentModel : stateModel,
      })),
    };
    const sourceDatabase = {
      sequelize: { getDialect: () => 'postgres' },
      getRepository: vi.fn(() => ({
        chunkWithCursor: vi.fn(async () => {
          markBuildStarted?.();
          await buildBlocked;
        }),
        findOne: vi.fn(async () => sourceModel),
      })),
    } as unknown as Database;
    const sourceCollection = {
      name: 'customs_processes',
      db: sourceDatabase,
      filterTargetKey: 'id',
      options: { titleField: 'title' },
      getFields: () => [field('id', 'bigInt', { primaryKey: true }), field('title', 'string')],
    } as unknown as Collection;
    const sourceModel = {
      get: () => ({ id: 1, title: 'Updated title' }),
    } as unknown as Model;
    const repository = new NocoBaseSearchIndexRepository({ db: pluginDatabase } as unknown as Plugin);
    const descriptor = describeCollection(sourceCollection, 'main');

    expect(descriptor).not.toBeNull();
    if (!descriptor) {
      throw new Error('The test collection must be searchable.');
    }
    const rebuild = repository.ensureSynchronized(descriptor, sourceDatabase, sourceCollection);
    await buildStarted;
    const update =
      kind === 'source'
        ? repository.upsertSourceModel('main', sourceCollection, sourceModel, {})
        : repository.refreshDependentSourceRecords(
            'main',
            [{ collectionName: sourceCollection.name, keyValues: { id: 1 } }],
            {},
          );
    await new Promise<void>((resolve) => setImmediate(resolve));

    const updatesDuringRebuild = documentUpsert.mock.calls.length;
    releaseBuild?.();
    await rebuild;
    await update;

    expect(updatesDuringRebuild).toBe(0);
    expect(documentUpsert).toHaveBeenCalledOnce();
  });
});
