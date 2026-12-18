/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import { QueryTypes } from 'sequelize';

// Earlier migrations run the same membership synchronizer before this table exists.
export async function synchronizeProcessCardNumbers(db: Database, transaction: Transaction) {
  const [tables] = await db.sequelize.query<{ cards: string | null }>(
    "SELECT to_regclass('logistics_process_cards') AS cards",
    { transaction, type: QueryTypes.SELECT },
  );
  if (!tables.cards) return;

  // The trip lock serializes allocation. A card shared by vehicles gets one slot,
  // and a reserved slot survives detaching or deleting the last card in a process.
  await db.sequelize.query(
    `WITH pending AS (
       SELECT DISTINCT membership.trip_number, link.shipment_id
       FROM logistics_trip_memberships membership
       JOIN transport_run_shipments link ON link.transport_run_id = membership.transport_run_id
       WHERE NOT EXISTS (
         SELECT 1 FROM logistics_process_cards existing
         WHERE existing.trip_number = membership.trip_number AND existing.shipment_id = link.shipment_id
       )
     ), offsets AS (
       SELECT pending.trip_number, COALESCE(MAX(existing.card_number), 0) AS last_number
       FROM (SELECT DISTINCT trip_number FROM pending) pending
       LEFT JOIN logistics_process_cards existing USING (trip_number)
       GROUP BY pending.trip_number
     )
     INSERT INTO logistics_process_cards(trip_number, shipment_id, card_number)
     SELECT pending.trip_number, pending.shipment_id, offsets.last_number +
       row_number() OVER (PARTITION BY pending.trip_number ORDER BY shipment.shipment_number, pending.shipment_id)
     FROM pending JOIN offsets USING (trip_number)
     JOIN shipments shipment ON shipment.id = pending.shipment_id`,
    { transaction },
  );
}

export async function readProcessCardNumbers(
  db: Database,
  transaction: Transaction,
  runIds: string[],
): Promise<Map<string, number>> {
  if (!runIds.length || db.sequelize.getDialect() !== 'postgres') return new Map();
  const rows = await db.sequelize.query<{ id: string; number: number }>(
    `SELECT DISTINCT link.shipment_id::text AS id, card.card_number AS number
     FROM logistics_trip_memberships membership
     JOIN transport_run_shipments link ON link.transport_run_id = membership.transport_run_id
     JOIN logistics_process_cards card ON card.trip_number = membership.trip_number AND card.shipment_id = link.shipment_id
     WHERE membership.transport_run_id IN (:runIds)`,
    { transaction, type: QueryTypes.SELECT, replacements: { runIds } },
  );
  return new Map(rows.map(({ id, number }) => [id, number]));
}
