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
import type { ProcessCatalogRow } from '../../application/ProcessCatalog';

export function readProcessRows(
  database: Database,
  owner?: { runId?: string; shipmentId?: string },
  transaction?: Transaction,
) {
  // Start from live links. Reserved card numbers can survive detachment from a process.
  const condition = owner?.runId ? 'WHERE r.id = :runId' : owner?.shipmentId ? 'WHERE s.id = :shipmentId' : '';
  // Search only needs the path. Load metadata for the full tree in the same query as its links.
  const metadata = owner
    ? ''
    : `, r."createdAt" AS "runCreatedAt", r."updatedAt" AS "runUpdatedAt",
         coalesce(nullif(ru.nickname, ''), ru.username) AS "runUpdatedByName",
         s."createdAt" AS "shipmentCreatedAt", s."updatedAt" AS "shipmentUpdatedAt",
         coalesce(nullif(su.nickname, ''), su.username) AS "shipmentUpdatedByName"`;
  const editors = owner
    ? ''
    : `LEFT JOIN users ru ON ru.id = r."updatedById"
       LEFT JOIN users su ON su.id = s."updatedById"`;
  return database.sequelize.query<ProcessCatalogRow>(
    `SELECT m.trip_number AS "processNumber", d.created_at AS "createdAt",
            r.id::text AS "runId", r.run_number AS "runNumber", v.registration_number AS registration,
            s.id::text AS "shipmentId", s.shipment_number AS "shipmentNumber",
            c.card_number AS "cardNumber", s.company_id::text AS "companyId" ${metadata}
       FROM transport_runs r
       LEFT JOIN transport_run_shipments link ON link.transport_run_id = r.id
       FULL JOIN shipments s ON s.id = link.shipment_id
       LEFT JOIN vehicles v ON v.id = r.vehicle_id
       LEFT JOIN logistics_trip_memberships m ON m.transport_run_id = r.id
       LEFT JOIN logistics_process_dates d ON d.trip_number = m.trip_number
       LEFT JOIN logistics_process_cards c ON c.trip_number = m.trip_number AND c.shipment_id = s.id
       ${editors}
       ${condition}
       ORDER BY d.created_at DESC NULLS LAST, m.trip_number DESC NULLS LAST,
                c.card_number, s.shipment_number, r.run_number`,
    { type: QueryTypes.SELECT, replacements: owner, transaction },
  );
}
