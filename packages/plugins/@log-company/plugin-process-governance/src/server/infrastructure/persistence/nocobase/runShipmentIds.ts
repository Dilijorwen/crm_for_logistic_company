/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Model, Transaction } from '@nocobase/database';
import type { EntityId } from '../../../domain/shared/Identifiers';
import { LOGISTICS_COLLECTIONS } from '../../../../shared/logistics';

export async function runShipmentIds(db: Database, runId: EntityId, transaction?: Transaction) {
  const lock = transaction?.LOCK.UPDATE;
  if (transaction) {
    // Serialize the entire association replacement even if this run has no links yet.
    const run = await db.getRepository(LOGISTICS_COLLECTIONS.runs).findOne({
      filterByTk: String(runId),
      fields: ['id'],
      transaction,
      lock,
    });
    if (!run) return;
  }
  const links: Model[] = await db.getRepository(LOGISTICS_COLLECTIONS.runShipments).find({
    filter: { transport_run_id: runId },
    fields: ['shipment_id'],
    sort: ['shipment_id'],
    transaction,
    lock,
  });
  return new Set(links.map((link) => String(link.get('shipment_id'))));
}
