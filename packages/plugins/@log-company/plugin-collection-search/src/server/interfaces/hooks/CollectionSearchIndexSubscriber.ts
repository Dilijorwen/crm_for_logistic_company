/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Collection, Database, Model, Transaction } from '@nocobase/database';
import type { WhereOptions } from 'sequelize';
import {
  type DependentSourceRecord,
  NocoBaseSearchIndexRepository,
  isSearchStorage,
} from '../../infrastructure/persistence/nocobase/NocoBaseSearchIndexRepository';

import { dependentRecordKey } from '../../infrastructure/persistence/nocobase/searchIndexRecords';

interface ModelEventOptions {
  transaction?: Transaction;
  collectionSearchDependents?: Map<string, DependentSourceRecord>;
}

interface BulkModelEventOptions extends ModelEventOptions {
  model?: typeof Model;
  where?: WhereOptions;
  individualHooks?: boolean;
  attributes?: Record<string, unknown>;
}

interface IndexBatch {
  collection: Collection;
  change: 'upsert' | 'remove';
  models: Model[];
  previous: DependentSourceRecord[];
}

interface SearchDataSource {
  name: string;
  collectionManager: {
    db?: Database;
  };
}

function sourceCollection(database: Database, model: Model): Collection | undefined {
  const modelConstructor = model.constructor as typeof Model & { collection?: Collection };
  const collection = modelConstructor.collection || database.getCollection(modelConstructor.name);
  return collection && !isSearchStorage(collection.name) ? collection : undefined;
}

export class CollectionSearchIndexSubscriber {
  constructor(
    private readonly dataSource: SearchDataSource,
    private readonly indexRepository: NocoBaseSearchIndexRepository,
  ) {}

  register(): void {
    const database = this.dataSource.collectionManager.db;
    if (!database) {
      return;
    }
    const { name } = this.dataSource;
    // Sequelize shares options across all parallel row hooks in a bulk operation.
    const batches = new WeakMap<ModelEventOptions, IndexBatch>();

    const rememberDependents = async (model: Model, options: ModelEventOptions) => {
      if (batches.has(options)) return;
      const collection = sourceCollection(database, model);
      if (!collection) return;
      const fields = this.indexRepository.mutationFields(name, collection);
      if (!fields.length) return;
      const before = fields.some((field) => model.changed(field))
        ? collection.model.build(Object.fromEntries(fields.map((field) => [field, model.previous(field)])), {
            raw: true,
            isNewRecord: false,
          })
        : model;
      const records = await this.indexRepository.collectDependentSourceRecords(name, collection, before, options);
      // Row hooks may run without bulk hooks. Keep every old owner even if RETURNING replaces the model instances.
      const previous = (options.collectionSearchDependents ??= new Map());
      for (const record of records) previous.set(dependentRecordKey(record), record);
    };
    const refreshIndex = async ({ collection, change, models, previous }: IndexBatch, options: ModelEventOptions) => {
      for (const model of models) {
        if (change === 'remove') await this.indexRepository.removeSourceModel(name, collection, model, options);
        else await this.indexRepository.upsertSourceModel(name, collection, model, options);
      }
      const current =
        change === 'remove'
          ? []
          : await this.indexRepository.collectDependentSourceRecords(name, collection, models, options);
      await this.indexRepository.refreshDependentSourceRecords(name, this.mergeDependents(previous, current), options);
    };
    const refreshRow = (change: IndexBatch['change']) => async (model: Model, options: ModelEventOptions) => {
      const batch = batches.get(options);
      if (batch) {
        if (change === 'upsert') batch.models.push(model);
        return;
      }
      const collection = sourceCollection(database, model);
      if (!collection) return;
      const previous = Array.from(options.collectionSearchDependents?.values() ?? []);
      delete options.collectionSearchDependents;
      await refreshIndex({ collection, change, models: [model], previous }, options);
    };
    database.on('beforeUpdate', rememberDependents);
    database.on('beforeDestroy', rememberDependents);
    database.on('afterCreate', refreshRow('upsert'));
    database.on('afterUpdate', refreshRow('upsert'));
    database.on('afterDestroy', refreshRow('remove'));
    database.on('afterBulkCreate', async (models: Model[], options: BulkModelEventOptions) => {
      const collection = models[0] ? sourceCollection(database, models[0]) : undefined;
      if (!collection || options.individualHooks) return;
      await refreshIndex({ collection, change: 'upsert', models, previous: [] }, options);
    });
    const prepareBatch = (change: IndexBatch['change']) => async (options: BulkModelEventOptions) => {
      const collection = options.model ? database.getCollection(options.model.name) : undefined;
      if (!collection || isSearchStorage(collection.name) || !options.where) return;
      const attributes = this.indexRepository.mutationFields(name, collection);
      if (!attributes.length) return;
      const batch: IndexBatch = { collection, change, models: [], previous: [] };
      batches.set(options, batch);
      if (change === 'upsert') {
        options.individualHooks = true;
        // Row hooks already see the updated values. Capture old links only when their keys can change.
        if (
          options.attributes &&
          !attributes.some((field) => Object.prototype.hasOwnProperty.call(options.attributes, field))
        )
          return;
      }
      const models = await collection.model.findAll({
        attributes,
        where: options.where,
        transaction: options.transaction,
      });
      if (change === 'remove') batch.models = models;
      batch.previous = await this.indexRepository.collectDependentSourceRecords(name, collection, models, options);
    };
    const finishBatch = async (options: BulkModelEventOptions) => {
      const batch = batches.get(options);
      if (!batch) return;
      batches.delete(options);
      await refreshIndex(batch, options);
    };
    database.on('beforeBulkUpdate', prepareBatch('upsert'));
    database.on('beforeBulkDestroy', prepareBatch('remove'));
    database.on('afterBulkUpdate', finishBatch);
    database.on('afterBulkDestroy', finishBatch);
  }

  private mergeDependents(
    previous: DependentSourceRecord[],
    current: DependentSourceRecord[],
  ): DependentSourceRecord[] {
    if (!previous.length) return current;
    if (!current.length) return previous;
    const merged = new Map<string, DependentSourceRecord>();
    for (const record of [...previous, ...current]) {
      merged.set(dependentRecordKey(record), record);
    }
    return Array.from(merged.values());
  }
}
