/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import { QueryTypes, type WhereOptions } from 'sequelize';
import {
  assertSeparateReexportCards,
  type ChangedRelation,
  planTripNumbers,
  type TransportLink,
  type VehicleConnection,
} from '../../../domain/logistics/TransportTrips';
import { synchronizeProcessCardNumbers } from './ProcessCardNumbers';
export { readProcessCardNumbers } from './ProcessCardNumbers';

export async function readTripNumbers(db: Database, transaction: Transaction, ids?: string[]) {
  const numbers = new Map<string, number>();
  if (db.sequelize.getDialect() !== 'postgres' || ids?.length === 0) return numbers;
  const rows = await db.sequelize.query<{ id: string; number: number }>(
    'SELECT transport_run_id::text AS id, trip_number AS number FROM logistics_trip_memberships' +
      (ids ? ' WHERE transport_run_id IN (:ids)' : ''),
    { transaction, type: QueryTypes.SELECT, replacements: { ids } },
  );
  for (const row of rows) numbers.set(row.id, row.number);
  return numbers;
}

export async function readVehicleConnections(db: Database, transaction: Transaction, readReexport = true) {
  const edges: VehicleConnection[] = [];
  if (db.sequelize.getDialect() !== 'postgres') return edges;
  // The earlier numbering migration also calls this adapter on a clean installation.
  const [tables] = await db.sequelize.query<{ manual: string | null; parents: string | null }>(
    "SELECT to_regclass('logistics_process_links') AS manual, to_regclass('transport_run_parent_links') AS parents",
    { transaction, type: QueryTypes.SELECT },
  );
  const reads: string[] = [];
  if (tables.manual)
    reads.push(
      'SELECT run_id::text AS "runId", anchor_id::text AS "sourceId", false AS reexport FROM logistics_process_links',
    );
  if (tables.parents && readReexport)
    reads.push(
      'SELECT child_run_id::text AS "runId", parent_run_id::text AS "sourceId", true AS reexport FROM transport_run_parent_links',
    );
  if (!reads.length) return edges;
  return db.sequelize.query<VehicleConnection>(reads.join(' UNION ALL '), { transaction, type: QueryTypes.SELECT });
}

export async function joinProcess(db: Database, transaction: Transaction, runId: string, anchorId: string) {
  await db.sequelize.query(
    'INSERT INTO logistics_process_links(run_id,anchor_id) VALUES (:runId,:anchorId) ON CONFLICT (run_id) DO NOTHING',
    { transaction, replacements: { runId, anchorId } },
  );
}

export async function lockTripNumbers(db: Database, transaction: Transaction) {
  await db.sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', {
    replacements: { key: 'log-company-transport-trip-numbers' },
    transaction,
  });
}

// Memberships disappear by cascade before the normal post-delete synchronization.
// Only an entire departing process should follow the deleted vehicle's comment cascade.
export async function transferDepartingProcesses(db: Database, transaction: Transaction, where: WhereOptions) {
  const runs = await db.getCollection('transport_runs').model.findAll({
    where,
    attributes: ['id'],
    order: [['id', 'ASC']],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!runs.length) return;
  await lockTripNumbers(db, transaction);
  const departing = await db.sequelize.query<{ number: number; id: string }>(
    `SELECT m.trip_number AS number, m.transport_run_id::text AS id
     FROM logistics_trip_memberships m
     WHERE m.transport_run_id IN (:ids)
       AND NOT EXISTS (
         SELECT 1 FROM logistics_trip_memberships survivor
         WHERE survivor.trip_number = m.trip_number AND survivor.transport_run_id NOT IN (:ids)
       )
     ORDER BY m.transport_run_id FOR UPDATE`,
    { transaction, type: QueryTypes.SELECT, replacements: { ids: runs.map((run) => run.get('id')) } },
  );
  const owners = new Map(departing.map(({ number, id }) => [number, id]));
  const transfers = Array.from(owners, ([from, runId]) => ({ from, runId }));
  if (transfers.length) await db.emitAsync('logistics.processNumbersTransferred', { transfers, transaction });
}

export async function synchronizeTripNumbers(
  db: Database,
  transaction: Transaction,
  changes: ChangedRelation[] = [],
  deleting?: ReadonlySet<string>,
) {
  await lockTripNumbers(db, transaction);
  const links = await db.sequelize.query<TransportLink>(
    `SELECT r.id::text AS "runId", link.shipment_id::text AS "shipmentId"
     FROM transport_runs r LEFT JOIN transport_run_shipments link ON r.id=link.transport_run_id
     ORDER BY r."createdAt" NULLS LAST,r.id`,
    { transaction, type: QueryTypes.SELECT },
  );
  const previous = await readTripNumbers(db, transaction);
  const connections = await readVehicleConnections(db, transaction);
  if (changes.length) assertSeparateReexportCards(links, connections, changes);
  const { updates, removed, transfers } = planTripNumbers(links, previous, connections, deleting);
  if (removed.length) {
    await db.sequelize.query('DELETE FROM logistics_trip_memberships WHERE transport_run_id IN (:removed)', {
      transaction,
      replacements: { removed },
    });
  }
  if (updates.length) {
    // Older migrations also allocate numbers, before the historical dates have been backfilled.
    const [schema] = await db.sequelize.query<{ dates: string | null }>(
      "SELECT to_regclass('logistics_process_dates') AS dates",
      { transaction, type: QueryTypes.SELECT },
    );
    const registerDates = schema.dates
      ? `, registered AS (
           INSERT INTO logistics_process_dates(trip_number)
           SELECT number FROM changes ON CONFLICT (trip_number) DO NOTHING
         )`
      : '';
    // Allocate one value for each new component, even when it contains many vehicles.
    await db.sequelize.query(
      `WITH changes AS MATERIALIZED (
       SELECT COALESCE((item->>'number')::integer,nextval('logistics_trip_number_seq')::integer) AS number, item->'runIds' AS ids
       FROM jsonb_array_elements(CAST(:updates AS jsonb)) WITH ORDINALITY AS source(item,ordinal)
       ORDER BY ordinal
     )${registerDates}
     INSERT INTO logistics_trip_memberships(transport_run_id,trip_number)
     SELECT id::bigint,number FROM changes CROSS JOIN LATERAL jsonb_array_elements_text(ids) AS run(id)
     ON CONFLICT(transport_run_id) DO UPDATE SET trip_number=excluded.trip_number`,
      { transaction, replacements: { updates: JSON.stringify(updates) } },
    );
  }
  await synchronizeProcessCardNumbers(db, transaction);
  if (transfers.length) await db.emitAsync('logistics.processNumbersTransferred', { transfers, transaction });
}
