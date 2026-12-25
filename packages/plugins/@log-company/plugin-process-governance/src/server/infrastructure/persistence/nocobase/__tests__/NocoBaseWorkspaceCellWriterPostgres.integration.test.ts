/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import { createMockDatabase, type Database } from '@nocobase/database';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import logisticsWorkItems from '../../../../collections/logisticsWorkItems';
import { NocoBaseWorkspaceCellWriter } from '../NocoBaseWorkspaceCellWriter';

const enabled = process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(enabled)('Быстрое редактирование общей ДТ в PostgreSQL', () => {
  let db: Database;
  let schema: string;

  beforeEach(async () => {
    if (
      !process.env.DB_DATABASE?.startsWith('logistics_test_') ||
      !process.env.DB_TEST_PREFIX?.startsWith('logistics_test')
    )
      throw new Error('Для проверки нужна отдельная база logistics_test_.');
    schema = 'logistics_cells_' + randomUUID().replaceAll('-', '');
    db = await createMockDatabase({ schema });
    db.on('afterConnect', async (client: { query(sql: string): Promise<unknown> }) => {
      await client.query('SET search_path TO ' + schema);
    });
    db.collection({ name: 'transport_runs', timestamps: false, fields: [{ type: 'integer', name: 'run_number' }] });
    db.collection({
      name: 'shipments',
      timestamps: false,
      fields: [
        { type: 'string', name: 'status' },
        { type: 'string', name: 'invoice_number' },
      ],
    });
    db.collection({
      name: 'transport_run_shipments',
      timestamps: false,
      fields: [
        { type: 'bigInt', name: 'transport_run_id' },
        { type: 'bigInt', name: 'shipment_id' },
      ],
    });
    db.collection({ ...logisticsWorkItems, schema });
    await db.sync();
    await db.sequelize.query(`
      INSERT INTO transport_runs(id, run_number) VALUES (10, 1), (11, 2);
      INSERT INTO shipments(id, status, invoice_number) VALUES (100, 'queue', 'INV-1');
      INSERT INTO transport_run_shipments(transport_run_id, shipment_id) VALUES (10, 100), (11, 100);
      CREATE VIEW logistics_work_items AS
        SELECT r.id::text || ':' || COALESCE(s.id::text, '0') AS id, r.id AS run_id, s.id AS shipment_id, s.status
        FROM transport_runs r
        LEFT JOIN transport_run_shipments l ON l.transport_run_id = r.id
        LEFT JOIN shipments s ON s.id = l.shipment_id
    `);
  });

  afterEach(async () => {
    try {
      if (db) await db.sequelize.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await db?.close();
    }
  });

  it.each(['смены статуса', 'отвязки от ТС'])('проверяет доступ заново после %s во время ожидания', async (change) => {
    const writer = new NocoBaseWorkspaceCellWriter(db);
    const source = { resource: 'shipments', sourceField: 'invoice_number' } as const;
    const context = { state: { currentUser: { id: 1 } } } as Context;
    const blocker = await db.sequelize.transaction();
    await db.sequelize.query('SELECT id FROM shipments WHERE id = 100 FOR UPDATE', { transaction: blocker });
    const editing = writer.update(
      { rowId: '10:100', source, value: 'INV-2', rowScope: { run_id: 10, status: 'queue' } },
      context,
    );
    try {
      await vi.waitFor(
        async () => {
          const [rows] = await db.sequelize.query(
            'SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))) AS waiting',
            { transaction: blocker },
          );
          expect(rows).toEqual([{ waiting: true }]);
        },
        { timeout: 5000 },
      );
      await db.sequelize.query(
        change === 'смены статуса'
          ? "UPDATE shipments SET status = 'release' WHERE id = 100"
          : 'DELETE FROM transport_run_shipments WHERE transport_run_id = 10 AND shipment_id = 100',
        { transaction: blocker },
      );
    } finally {
      await blocker.commit();
      await editing;
    }
    expect(await editing).toBe('row-unavailable');
    expect((await db.getRepository('shipments').findById(100))?.get('invoice_number')).toBe('INV-1');
    expect(await writer.update({ rowId: '11:100', source, value: 'INV-3', rowScope: { run_id: 11 } }, context)).toBe(
      'updated',
    );
    expect((await db.getRepository('shipments').findById(100))?.get('invoice_number')).toBe('INV-3');
  });
});
