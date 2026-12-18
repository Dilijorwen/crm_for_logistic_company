/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import type { WhereOptions } from 'sequelize';
import { LOGISTICS_COLLECTIONS } from '../../../shared/logistics';

import { type ChangedRelation } from '../../domain/logistics/TransportTrips';
import { LogisticsError } from '../../domain/logistics/LogisticsError';
import { asLogisticsHttpError } from '../logistics/LogisticsHttpError';
import { creatingProcess, processAnchor } from '../processAnchor';

interface Options {
  transaction?: Transaction;
}
interface UpdateOptions extends Options {
  sanitized?: boolean;
  values?: Record<string, unknown>;
  associationContext?: unknown;
}
interface LinkModel {
  get(field: string): unknown;
}

export function registerTransportTripHooks(
  db: Database,
  synchronize: (transaction: Transaction, changes?: ChangedRelation[], deleting?: ReadonlySet<string>) => Promise<void>,
  join?: (transaction: Transaction, runId: string, anchorId: string) => Promise<void>,
  prepareDeletion?: (transaction: Transaction, where: WhereOptions) => Promise<void>,
) {
  if (db.sequelize.getDialect() !== 'postgres') return;
  const { runShipments, runParents, runs, shipments } = LOGISTICS_COLLECTIONS;
  const removing = new WeakMap<Transaction, Set<string>>();
  const edits = new WeakMap<Transaction, { owner: LinkModel; changes?: ChangedRelation[] }>();
  const bulkDeletes = new WeakSet<Options>();

  async function sync(options: Options = {}, changes: ChangedRelation[] = []) {
    const transaction = options.transaction;
    const edit = transaction && edits.get(transaction);
    if (edit) {
      (edit.changes ??= []).push(...changes);
      return;
    }
    try {
      if (transaction) await synchronize(transaction, changes, removing.get(transaction));
      else await db.sequelize.transaction((tx) => synchronize(tx, changes));
    } catch (error) {
      if (error instanceof LogisticsError) throw asLogisticsHttpError(error);
      throw error;
    }
  }
  db.on(
    'logistics.runsSelectedForDeletion',
    ({ transaction, runIds }: { transaction: Transaction; runIds: string[] }) => {
      removing.set(transaction, new Set(runIds));
    },
  );
  db.on(runs + '.beforeDestroy', async (row: LinkModel, options: Options) => {
    const { transaction } = options;
    if (!transaction) return;
    const ids = removing.get(transaction) ?? new Set<string>();
    const id = String(row.get('id'));
    ids.add(id);
    removing.set(transaction, ids);
    if (!bulkDeletes.has(options)) await prepareDeletion?.(transaction, { id });
  });

  // Repository.update calls set() before creating new children. Only the completed
  // association set represents the edited process. Direct model writes have no completion event.
  for (const collection of [runs, shipments]) {
    const fields = collection === runs ? ['shipments', 'parent_runs', 'child_runs'] : ['runs'];
    db.on(collection + '.beforeUpdate', (owner: LinkModel, options: UpdateOptions) => {
      const { transaction, values } = options;
      if (!transaction || !options.sanitized || options.associationContext || edits.has(transaction)) return;
      if (values && fields.some((field) => Object.prototype.hasOwnProperty.call(values, field))) {
        edits.set(transaction, { owner });
      }
    });
    db.on(collection + '.afterUpdateWithAssociations', async (owner: LinkModel, options: Options) => {
      const transaction = options.transaction;
      if (!transaction) return;
      const edit = edits.get(transaction);
      if (edit?.owner !== owner) return;
      edits.delete(transaction);
      if (edit.changes) await sync(options, edit.changes);
    });
  }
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
    // Sequelize sends both the individual events and a final bulk event.
    db.on(collection + '.beforeBulkDestroy', async (options: Options & { where?: WhereOptions }) => {
      bulkDeletes.add(options);
      if (collection === runs && options.transaction && options.where) {
        await prepareDeletion?.(options.transaction, options.where);
      }
    });
    db.on(collection + '.afterDestroy', (_row: unknown, options: Options) => {
      if (!bulkDeletes.has(options)) return sync(options);
    });
    db.on(collection + '.afterBulkDestroy', (options: Options) => sync(options));
  }
}
