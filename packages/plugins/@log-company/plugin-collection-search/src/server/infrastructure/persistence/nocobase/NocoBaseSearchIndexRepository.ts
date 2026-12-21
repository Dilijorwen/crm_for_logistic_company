/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Collection, Database, Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type { CollectionSearchDescriptor, RecordKeyValues } from '../../../application/ports/CollectionSearchGateway';
import { describeCollection, schemaSignature, sourceProjection } from './searchIndexSchema';
import {
  type DependentSourceRecord,
  dependentRecordKey,
  documentValues,
  modelValues,
  recordKeyValues,
  serializeRecordKey,
} from './searchIndexRecords';

export { describeCollection, recordKeyValues, serializeRecordKey, type DependentSourceRecord };

const DOCUMENTS_COLLECTION = 'lc_collection_search_documents';
const STATES_COLLECTION = 'lc_collection_search_states';
const INDEX_CHUNK_SIZE = 500;

export function isSearchStorage(collectionName: string): boolean {
  return collectionName === DOCUMENTS_COLLECTION || collectionName === STATES_COLLECTION;
}

interface SearchStateRow {
  schemaSignature: string;
  status: string;
}

interface TransactionOptions {
  transaction?: Transaction;
}

interface IndexedCollectionRegistration {
  descriptor: CollectionSearchDescriptor;
  database: Database;
  collection: Collection;
}

interface RegisteredDataSource {
  collectionManager: {
    db?: Database;
  };
}

export class NocoBaseSearchIndexRepository {
  private readonly indexedCollections = new Set<string>();
  private readonly synchronization = new Map<string, { signature: string; pending: Promise<void> }>();
  private readonly registrations = new Map<string, IndexedCollectionRegistration>();

  constructor(private readonly plugin: Plugin) {}

  async loadReadyStates(): Promise<void> {
    const stateCollection = this.plugin.db.getCollection(STATES_COLLECTION);
    if (!stateCollection) {
      return;
    }
    const rows = await this.plugin.db.getRepository(STATES_COLLECTION).find({
      filter: { status: 'ready' },
      fields: ['dataSourceKey', 'collectionName'],
    });
    for (const row of rows) {
      const dataSourceKey = String(row.get('dataSourceKey'));
      const collectionName = String(row.get('collectionName'));
      const key = this.collectionKey(dataSourceKey, collectionName);
      this.indexedCollections.add(key);
      const dataSource = this.plugin.app.dataSourceManager.get(dataSourceKey) as RegisteredDataSource | undefined;
      const database = dataSource?.collectionManager.db;
      const collection = database?.getCollection(collectionName);
      if (
        !database ||
        !collection ||
        database.sequelize !== this.plugin.db.sequelize ||
        isSearchStorage(collectionName)
      ) {
        continue;
      }
      const descriptor = describeCollection(collection, dataSourceKey);
      if (descriptor) {
        this.registrations.set(key, { descriptor, database, collection });
      }
    }
  }

  isEnabled(dataSourceKey: string, collectionName: string): boolean {
    return this.indexedCollections.has(this.collectionKey(dataSourceKey, collectionName));
  }

  mutationFields(dataSourceKey: string, collection: Collection): string[] {
    const keys = new Set<string>();
    const source = this.registrations.get(this.collectionKey(dataSourceKey, collection.name));
    source?.descriptor.keyFields.forEach((field) => keys.add(field));
    for (const { database, descriptor } of this.registrations.values()) {
      if (database !== collection.db || descriptor.dataSourceKey !== dataSourceKey) continue;
      for (const relation of descriptor.relations) {
        if (relation.targetCollectionName === collection.name) keys.add(relation.targetKey);
        if (relation.throughCollectionName === collection.name && relation.throughSourceKey)
          keys.add(relation.throughSourceKey);
      }
    }
    return [...keys];
  }

  async ensureSynchronized(
    descriptor: CollectionSearchDescriptor,
    sourceDatabase: Database,
    sourceCollection: Collection,
  ): Promise<void> {
    const key = this.collectionKey(descriptor.dataSourceKey, descriptor.collectionName);
    const signature = schemaSignature(descriptor);
    const previous = this.synchronization.get(key);
    if (previous?.signature === signature) return previous.pending;

    const run = async () => {
      this.registrations.set(key, { descriptor, database: sourceDatabase, collection: sourceCollection });
      if (!this.usesPostgresLock(sourceDatabase)) {
        return this.synchronize(descriptor, signature, sourceDatabase);
      }
      return this.plugin.db.sequelize.transaction(async (transaction) => {
        await this.lockIndex(descriptor.dataSourceKey, descriptor.collectionName, transaction, false);
        await this.synchronize(descriptor, signature, sourceDatabase, transaction);
      });
    };
    // A different schema needs its own attempt even if the previous build failed.
    const pending = previous ? previous.pending.then(run, run) : run();
    this.synchronization.set(key, { signature, pending });
    try {
      await pending;
    } finally {
      if (this.synchronization.get(key)?.pending === pending) this.synchronization.delete(key);
    }
  }

  async collectDependentSourceRecords(
    dataSourceKey: string,
    changedCollection: Collection,
    changedModel: Model | Model[],
    options: TransactionOptions,
  ): Promise<DependentSourceRecord[]> {
    const models = Array.isArray(changedModel) ? changedModel : [changedModel];
    const records = new Map<string, DependentSourceRecord>();
    for (const registration of this.registrations.values()) {
      const { descriptor, database, collection } = registration;
      if (descriptor.dataSourceKey !== dataSourceKey || database !== changedCollection.db) continue;
      const collect = async (changedKey: string, sourcePath: string) => {
        const values = [...new Set(models.map((model) => model.get(changedKey)).filter((value) => value != null))];
        for (let offset = 0; offset < values.length; offset += INDEX_CHUNK_SIZE) {
          const batch = values.slice(offset, offset + INDEX_CHUNK_SIZE);
          const sourceModels = await database.getRepository(collection.name).find({
            filter: { [sourcePath]: batch.length === 1 ? batch[0] : { $in: batch } },
            fields: descriptor.keyFields,
            transaction: options.transaction,
          });
          for (const source of sourceModels) this.addDependentRecord(records, registration, modelValues(source));
        }
      };
      for (const relation of descriptor.relations) {
        if (relation.targetCollectionName === changedCollection.name) {
          await collect(relation.targetKey, `${relation.fieldName}.${relation.targetKey}`);
        }
        if (relation.throughCollectionName === changedCollection.name && relation.throughSourceKey) {
          await collect(relation.throughSourceKey, relation.sourceKey);
        }
      }
    }
    return [...records.values()];
  }

  async refreshDependentSourceRecords(
    dataSourceKey: string,
    records: DependentSourceRecord[],
    options: TransactionOptions,
  ): Promise<void> {
    for (const record of records) {
      const registration = this.registrations.get(this.collectionKey(dataSourceKey, record.collectionName));
      if (!registration) {
        continue;
      }
      await this.updateIndex(registration.descriptor, registration.database, options, (transaction) =>
        this.upsertRecord(registration.descriptor, registration.database, record.keyValues, transaction),
      );
    }
  }

  async refreshDependentsOfChangedModel(
    dataSourceKey: string,
    changedCollection: Collection,
    changedModel: Model,
    options: TransactionOptions,
  ): Promise<void> {
    const records = await this.collectDependentSourceRecords(dataSourceKey, changedCollection, changedModel, options);
    await this.refreshDependentSourceRecords(dataSourceKey, records, options);
  }

  async upsertSourceModel(
    dataSourceKey: string,
    sourceCollection: Collection,
    model: Model,
    options: TransactionOptions,
  ): Promise<void> {
    const descriptor = this.registrations.get(this.collectionKey(dataSourceKey, sourceCollection.name))?.descriptor;
    if (!descriptor) {
      return;
    }
    const keys = recordKeyValues(modelValues(model), descriptor.keyFields);
    if (!keys) {
      return;
    }
    await this.updateIndex(descriptor, sourceCollection.db, options, (transaction) =>
      this.upsertRecord(descriptor, sourceCollection.db, keys, transaction),
    );
  }

  private async upsertRecord(
    descriptor: CollectionSearchDescriptor,
    database: Database,
    keys: RecordKeyValues,
    transaction?: Transaction,
  ): Promise<void> {
    const sourceModel = await database.getRepository(descriptor.collectionName).findOne({
      filter: keys,
      ...sourceProjection(descriptor),
      transaction,
    });
    if (!sourceModel) {
      return;
    }
    const values = documentValues(descriptor, modelValues(sourceModel));
    if (!values) {
      return;
    }
    await this.documentsModel().upsert(values, {
      transaction: database === this.plugin.db || this.usesPostgresLock(database) ? transaction : undefined,
      hooks: false,
      conflictFields: ['dataSourceKey', 'collectionName', 'recordKey'],
    });
  }

  async removeSourceModel(
    dataSourceKey: string,
    sourceCollection: Collection,
    model: Model,
    options: TransactionOptions,
  ): Promise<void> {
    const descriptor = this.registrations.get(this.collectionKey(dataSourceKey, sourceCollection.name))?.descriptor;
    if (!descriptor) {
      return;
    }
    const keys = recordKeyValues(modelValues(model), descriptor.keyFields);
    if (!keys) {
      return;
    }
    await this.updateIndex(descriptor, sourceCollection.db, options, async (transaction) => {
      await this.documentsModel().destroy({
        where: { dataSourceKey, collectionName: sourceCollection.name, recordKey: serializeRecordKey(keys) },
        transaction:
          sourceCollection.db === this.plugin.db || this.usesPostgresLock(sourceCollection.db)
            ? transaction
            : undefined,
        hooks: false,
      });
    });
  }

  private async synchronize(
    descriptor: CollectionSearchDescriptor,
    signature: string,
    sourceDatabase: Database,
    transaction?: Transaction,
  ): Promise<void> {
    const state = (await this.plugin.db.getRepository(STATES_COLLECTION).findOne({
      filter: {
        dataSourceKey: descriptor.dataSourceKey,
        collectionName: descriptor.collectionName,
      },
      fields: ['schemaSignature', 'status'],
      transaction,
    })) as Model | null;
    const stateValues = state?.toJSON() as unknown as SearchStateRow | undefined;
    if (stateValues?.status === 'ready' && stateValues.schemaSignature === signature) {
      this.indexedCollections.add(this.collectionKey(descriptor.dataSourceKey, descriptor.collectionName));
      return;
    }

    await this.writeState(descriptor, signature, 'building', transaction);
    try {
      await this.documentsModel().destroy({
        where: {
          dataSourceKey: descriptor.dataSourceKey,
          collectionName: descriptor.collectionName,
        },
        transaction,
        hooks: false,
      });
      const sourceRepository = sourceDatabase.getRepository(descriptor.collectionName);
      const indexModels = async (models: Model[]) => {
        const documents = models
          .map((model) => documentValues(descriptor, modelValues(model)))
          .filter((value): value is Record<string, unknown> => Boolean(value));
        if (documents.length) {
          await this.documentsModel().bulkCreate(documents, { transaction, hooks: false });
        }
      };
      const query = {
        ...sourceProjection(descriptor),
        transaction,
      };
      if (sourceDatabase.sequelize.getDialect() === 'sqlite') {
        let offset = 0;
        let models: Model[];
        do {
          models = await sourceRepository.find({ ...query, offset, limit: INDEX_CHUNK_SIZE });
          await indexModels(models);
          offset += INDEX_CHUNK_SIZE;
        } while (models.length === INDEX_CHUNK_SIZE);
      } else {
        await sourceRepository.chunkWithCursor({
          ...query,
          chunkSize: INDEX_CHUNK_SIZE,
          callback: indexModels,
        });
      }
      await this.writeState(descriptor, signature, 'ready', transaction, new Date());
      this.indexedCollections.add(this.collectionKey(descriptor.dataSourceKey, descriptor.collectionName));
    } catch (error) {
      this.indexedCollections.delete(this.collectionKey(descriptor.dataSourceKey, descriptor.collectionName));
      if (!transaction) await this.writeState(descriptor, signature, 'failed');
      throw error;
    }
  }

  private async writeState(
    descriptor: CollectionSearchDescriptor,
    signature: string,
    status: 'building' | 'ready' | 'failed',
    transaction?: Transaction,
    indexedAt?: Date,
  ): Promise<void> {
    await this.statesModel().upsert(
      {
        dataSourceKey: descriptor.dataSourceKey,
        collectionName: descriptor.collectionName,
        schemaSignature: signature,
        status,
        indexedAt: indexedAt || null,
        errorMessage: null,
      },
      {
        conflictFields: ['dataSourceKey', 'collectionName'],
        transaction,
        hooks: false,
      },
    );
  }

  private documentsModel() {
    return this.plugin.db.getCollection(DOCUMENTS_COLLECTION).model;
  }

  private statesModel() {
    return this.plugin.db.getCollection(STATES_COLLECTION).model;
  }

  private collectionKey(dataSourceKey: string, collectionName: string): string {
    return `${dataSourceKey}:${collectionName}`;
  }

  private addDependentRecord(
    records: Map<string, DependentSourceRecord>,
    registration: IndexedCollectionRegistration,
    values: Record<string, unknown>,
  ): void {
    const keyValues = recordKeyValues(values, registration.descriptor.keyFields);
    if (!keyValues) {
      return;
    }
    const record = { collectionName: registration.collection.name, keyValues };
    records.set(dependentRecordKey(record), record);
  }

  private async waitForSynchronization(dataSourceKey: string, collectionName: string): Promise<void> {
    const synchronization = this.synchronization.get(this.collectionKey(dataSourceKey, collectionName));
    if (synchronization) {
      await synchronization.pending;
    }
  }

  private usesPostgresLock(database: Database): boolean {
    return database.sequelize === this.plugin.db.sequelize && database.sequelize.getDialect() === 'postgres';
  }

  private async lockIndex(
    dataSourceKey: string,
    collectionName: string,
    transaction: Transaction,
    shared: boolean,
  ): Promise<void> {
    const sql = shared
      ? 'SELECT pg_advisory_xact_lock_shared(hashtext($scope), hashtext($collection))'
      : 'SELECT pg_advisory_xact_lock(hashtext($scope), hashtext($collection))';
    await this.plugin.db.sequelize.query(sql, {
      bind: { scope: `lc_collection_search:${dataSourceKey}`, collection: collectionName },
      transaction,
    });
  }

  private async updateIndex(
    { dataSourceKey, collectionName }: CollectionSearchDescriptor,
    database: Database,
    options: TransactionOptions,
    update: (transaction?: Transaction) => Promise<void>,
  ): Promise<void> {
    if (this.usesPostgresLock(database)) {
      const run = async (transaction: Transaction) => {
        await this.lockIndex(dataSourceKey, collectionName, transaction, true);
        const state = await database.getRepository(STATES_COLLECTION).findOne({
          filter: { dataSourceKey, collectionName, status: 'ready' },
          fields: ['status'],
          transaction,
        });
        if (state) await update(transaction);
      };
      if (options.transaction) await run(options.transaction);
      else await database.sequelize.transaction(run);
      return;
    }
    await this.waitForSynchronization(dataSourceKey, collectionName);
    if (this.isEnabled(dataSourceKey, collectionName)) await update(options.transaction);
  }
}
