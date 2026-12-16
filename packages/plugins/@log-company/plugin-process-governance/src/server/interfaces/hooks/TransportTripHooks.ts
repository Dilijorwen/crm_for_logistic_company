/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import { LOGISTICS_COLLECTIONS } from '../../../shared/logistics';

import { type ChangedRelation } from '../../domain/logistics/TransportTrips';
import { LogisticsError } from '../../domain/logistics/LogisticsError';
import { asLogisticsHttpError } from '../logistics/LogisticsHttpError';
import { creatingProcess, processAnchor } from '../processAnchor';

interface Options {
  transaction?: Transaction;
}
interface LinkModel {
  get(field: string): unknown;
}

export function registerTransportTripHooks(
  db: Database,
  synchronize: (transaction: Transaction, changes?: ChangedRelation[]) => Promise<void>,
  join?: (transaction: Transaction, runId: string, anchorId: string) => Promise<void>,
) {
  if (db.sequelize.getDialect() !== 'postgres') return;
  async function sync(options: Options = {}, changes: ChangedRelation[] = []) {
    try {
      if (options.transaction) await synchronize(options.transaction, changes);
      else await db.sequelize.transaction((tx) => synchronize(tx, changes));
    } catch (error) {
      if (error instanceof LogisticsError) throw asLogisticsHttpError(error);
      throw error;
    }
  }
  const { runShipments, runParents, runs, shipments } = LOGISTICS_COLLECTIONS;
  if (join)
    db.on(runs + '.afterCreate', async (row: LinkModel, options: Options) => {
      const batch = creatingProcess.getStore();
      const anchor = processAnchor.getStore() ?? batch?.id;
      if (batch && !anchor) batch.id = String(row.get('id'));
      if (!anchor) return;
      if (!options.transaction) throw new Error('Для добавления ТС требуется транзакция.');
      await join(options.transaction, String(row.get('id')), anchor);
      await sync(options);
    });
  for (const collection of [runShipments, runParents]) {
    const change = (row: LinkModel): ChangedRelation =>
      collection === runParents
        ? { runId: String(row.get('child_run_id')), sourceId: String(row.get('parent_run_id')) }
        : { runId: String(row.get('transport_run_id')), shipmentId: String(row.get('shipment_id')) };
    for (const event of ['afterCreate', 'afterUpdate'])
      db.on(collection + '.' + event, (row: LinkModel, options: Options) => sync(options, [change(row)]));
    db.on(collection + '.afterBulkCreate', (rows: LinkModel[], options: Options) => sync(options, rows.map(change)));
    db.on(collection + '.beforeBulkUpdate', (options: { individualHooks?: boolean }) => {
      options.individualHooks = true;
    });
    db.on(collection + '.afterBulkUpdate', (options: Options) => sync(options));
  }
  for (const collection of [runShipments, runParents, runs, shipments]) {
    db.on(collection + '.afterDestroy', (_row: unknown, options: Options) => sync(options));
    db.on(collection + '.afterBulkDestroy', (options: Options) => sync(options));
  }
}
