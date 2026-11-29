/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, type Database, type MigrationContext } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import RemoveRedundantRunShipmentIndex from '../20261129011000-remove-redundant-run-shipment-index';
import CreateLogisticsSchema from '../20260915090000-create-logistics-schema';

const enabled = process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(enabled)('redundant run shipment index PostgreSQL migration', () => {
  let database: Database;
  let migration: RemoveRedundantRunShipmentIndex;

  beforeAll(async () => {
    if (!process.env.DB_TEST_PREFIX?.startsWith('logistics_test'))
      throw new Error('An isolated logistics_test prefix is required.');
    database = await createMockDatabase();
    database.collection({
      name: 'collections',
      autoGenId: false,
      fields: [{ type: 'string', name: 'name', primaryKey: true }],
    });
    await database.sync();
    await database.sequelize.query(`
      CREATE TABLE index_test_runs(id bigint PRIMARY KEY);
      CREATE TABLE index_test_shipments(id bigint PRIMARY KEY);
      CREATE TABLE transport_run_shipments(
        transport_run_id bigint REFERENCES index_test_runs(id) ON DELETE CASCADE,
        shipment_id bigint REFERENCES index_test_shipments(id) ON DELETE CASCADE,
        PRIMARY KEY(transport_run_id, shipment_id)
      );
      CREATE TABLE transport_runs(id bigint PRIMARY KEY, run_number integer NOT NULL);
      CREATE TABLE shipments(id bigint PRIMARY KEY, shipment_number integer NOT NULL);
      CREATE TABLE transport_run_managers(transport_run_id bigint, user_id bigint);
      CREATE TABLE transport_run_declarants(transport_run_id bigint, user_id bigint);
      CREATE TABLE transport_run_parent_links(child_run_id bigint, parent_run_id bigint);
      INSERT INTO transport_runs VALUES (1, 1);
      INSERT INTO shipments VALUES (1, 1);
      INSERT INTO index_test_runs VALUES (1);
      INSERT INTO index_test_shipments VALUES (1);
    `);
    migration = new RemoveRedundantRunShipmentIndex({ db: database } as MigrationContext);
  });

  beforeEach(async () => {
    await database.sequelize.query(`
      TRUNCATE transport_run_shipments;
      CREATE UNIQUE INDEX IF NOT EXISTS transport_run_shipments_pair_unique ON transport_run_shipments(transport_run_id, shipment_id);
    `);
  });

  afterAll(async () => {
    if (database) await database.close();
  });

  async function indexNames() {
    const [rows] = await database.sequelize.query(`SELECT indexname FROM pg_indexes
      WHERE schemaname = current_schema() AND tablename = 'transport_run_shipments'`);
    return (rows as Array<{ indexname: string }>).map((row) => row.indexname);
  }

  it('keeps the primary key, rows and foreign keys while removing the duplicate once', async () => {
    await database.sequelize.query('INSERT INTO transport_run_shipments VALUES (1, 1)');
    await migration.up();
    await migration.up();
    expect(await indexNames()).toContain('transport_run_shipments_pkey');
    expect(await indexNames()).not.toContain('transport_run_shipments_pair_unique');
    const [rows] = await database.sequelize.query('SELECT * FROM transport_run_shipments');
    expect(rows).toHaveLength(1);
    await expect(database.sequelize.query('INSERT INTO transport_run_shipments VALUES (1, 1)')).rejects.toThrow();
    await expect(database.sequelize.query('INSERT INTO transport_run_shipments VALUES (999, 1)')).rejects.toThrow();
  });

  it('preserves the unique index if its primary-key replacement is missing', async () => {
    await database.sequelize.query('ALTER TABLE transport_run_shipments DROP CONSTRAINT transport_run_shipments_pkey');
    try {
      await migration.up();
      expect(await indexNames()).toContain('transport_run_shipments_pair_unique');
    } finally {
      await database.sequelize.query(
        'ALTER TABLE transport_run_shipments ADD PRIMARY KEY(transport_run_id, shipment_id)',
      );
    }
  });

  it('keeps immediate pair uniqueness when the primary key is deferred', async () => {
    await database.sequelize.query(`ALTER TABLE transport_run_shipments DROP CONSTRAINT transport_run_shipments_pkey;
      ALTER TABLE transport_run_shipments ADD PRIMARY KEY(transport_run_id, shipment_id) DEFERRABLE INITIALLY DEFERRED`);
    try {
      await migration.up();
      expect(await indexNames()).toContain('transport_run_shipments_pair_unique');
    } finally {
      await database.sequelize.query(`ALTER TABLE transport_run_shipments DROP CONSTRAINT transport_run_shipments_pkey;
        ALTER TABLE transport_run_shipments ADD PRIMARY KEY(transport_run_id, shipment_id)`);
    }
  });

  it('can restore the duplicate index on rollback without changing the primary key', async () => {
    await migration.up();
    await migration.down();
    expect(await indexNames()).toContain('transport_run_shipments_pair_unique');
    expect(await indexNames()).toContain('transport_run_shipments_pkey');
    await migration.up();
    expect(await indexNames()).not.toContain('transport_run_shipments_pair_unique');
  });

  it('runs after the historical afterLoad schema migration on a fresh installation', async () => {
    await database.sequelize.query('DROP INDEX transport_run_shipments_pair_unique');
    const context = { db: database } as MigrationContext;
    const creation = new CreateLogisticsSchema(context);
    creation.name = '20260915090000-create-logistics-schema/@log-company/plugin-process-governance';
    const cleanup = new RemoveRedundantRunShipmentIndex(context);
    cleanup.name = '20261129011000-remove-redundant-run-shipment-index/@log-company/plugin-process-governance';
    const migrations = [cleanup, creation];
    for (const phase of ['afterSync', 'afterLoad']) {
      const migrator = database.createMigrator({ migrations: migrations.filter((item) => item.on === phase) });
      await migrator.up();
    }
    expect(await indexNames()).not.toContain('transport_run_shipments_pair_unique');
    expect(await indexNames()).toContain('transport_run_shipments_pkey');
  });
});
