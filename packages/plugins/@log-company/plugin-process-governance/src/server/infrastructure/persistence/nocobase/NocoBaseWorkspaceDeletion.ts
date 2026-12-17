/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createUserProvider, parseJsonTemplate } from '@nocobase/acl';
import type { Context } from '@nocobase/actions';
import type { Database, Filter, Model, Transaction } from '@nocobase/database';
import { createHash } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import type { WorkspaceDeletionRecord } from '../../../../shared/workspaceDeletion';
import {
  WorkspaceDeletionError,
  type WorkspaceDeletionLink,
  type WorkspaceDeletionSession,
  type WorkspaceDeletionSelection,
  type WorkspaceDeletionUnitOfWork,
} from '../../../application/logistics/DeleteWorkspaceShipments';

interface Permission {
  params?: { filter?: Filter; fields?: string[] };
}
type AuthorizedContext = Context & { can?: (request: { resource: string; action: string }) => Permission | null };

class DeletionSession implements WorkspaceDeletionSession {
  constructor(
    private readonly db: Database,
    private readonly context: AuthorizedContext,
    private readonly transaction: Transaction,
  ) {}

  async select(rowIds: string[]): Promise<WorkspaceDeletionSelection> {
    const rows = await this.db.getRepository('logistics_work_items').find({
      filter: { id: { $in: rowIds } },
      fields: ['id'],
      transaction: this.transaction,
    });
    if (rows.length !== rowIds.length)
      throw new WorkspaceDeletionError(
        'NOT_FOUND',
        'Часть выбранных поставок уже удалена или отвязана. Обновите список.',
      );
    const shipmentIds = Array.from(new Set(rowIds.map((id) => id.split(':')[1])));
    return this.lockSelection({ shipmentIds, runIds: [] });
  }

  async lockSelection(
    { shipmentIds, runIds: selectedRuns }: WorkspaceDeletionSelection,
    verifyPreview = false,
  ): Promise<WorkspaceDeletionSelection> {
    const selectedRunLinks = verifyPreview ? await this.findLinks({ runIds: selectedRuns, shipmentIds: [] }) : [];
    const lockedShipmentIds = new Set([...shipmentIds, ...selectedRunLinks.map((link) => link.shipmentId)]);
    await this.lockRecords('shipments', [...lockedShipmentIds]);
    const links = await this.findLinks({ runIds: [], shipmentIds });
    const linkedRuns = new Set(links.map((link) => link.runId));
    const lockedRunIds = [...new Set([...linkedRuns, ...selectedRuns])];
    await this.lockRecords('transport_runs', lockedRunIds);

    // The parent locks prevent new references. Stabilize existing links too, because foreign
    // keys do not lock the parent when a row in the junction table is removed.
    const currentLinks = await this.findLinks(
      {
        shipmentIds: [...lockedShipmentIds],
        runIds: verifyPreview ? lockedRunIds : [],
      },
      true,
    );
    if (verifyPreview) {
      const selected = new Set(selectedRuns);
      if (currentLinks.some((link) => selected.has(link.runId) && !lockedShipmentIds.has(link.shipmentId))) {
        throw new WorkspaceDeletionError('SELECTION_CHANGED', 'Связи записей изменились. Проверьте выбор ещё раз.');
      }
    }
    const shipmentSelection = new Set(shipmentIds);
    const runIds = [
      ...new Set(currentLinks.filter((link) => shipmentSelection.has(link.shipmentId)).map((link) => link.runId)),
    ];
    if (!verifyPreview) {
      for (const runId of runIds) await this.assertPermission('transport_runs', 'list', runId);
    }
    if (selectedRuns.length) {
      await this.db.emitAsync('logistics.runsSelectedForDeletion', {
        runIds: selectedRuns,
        transaction: this.transaction,
      });
    }
    return { shipmentIds, runIds };
  }

  async findLinks({ shipmentIds, runIds }: WorkspaceDeletionSelection, lock = false): Promise<WorkspaceDeletionLink[]> {
    const scopes = [];
    if (shipmentIds.length) scopes.push({ shipment_id: { $in: shipmentIds } });
    if (runIds.length) scopes.push({ transport_run_id: { $in: runIds } });
    if (!scopes.length) return [];
    const rows: Model[] = await this.db.getRepository('transport_run_shipments').find({
      filter: { $or: scopes },
      fields: ['transport_run_id', 'shipment_id'],
      sort: ['transport_run_id', 'shipment_id'],
      transaction: this.transaction,
      ...(lock ? { lock: this.transaction.LOCK.UPDATE } : {}),
    });
    return rows.map((row) => ({
      runId: String(row.get('transport_run_id')),
      shipmentId: String(row.get('shipment_id')),
    }));
  }

  async permittedRecords(
    kind: 'run' | 'shipment',
    action: 'list' | 'destroy',
    ids: string[],
  ): Promise<Map<string, WorkspaceDeletionRecord>> {
    if (!ids.length) return new Map();
    const [resource, numberField] =
      kind === 'run' ? ['transport_runs', 'run_number'] : ['shipments', 'shipment_number'];
    const permission = this.context.can?.({ resource, action });
    if (!permission) return new Map();
    const scope = await this.permissionFilter(permission);
    const selection = { id: { $in: ids } };
    const canReadNumber =
      action === 'list' && (!permission.params?.fields || permission.params.fields.includes(numberField));
    const rows: Model[] = await this.db.getRepository(resource).find({
      filter: scope ? { $and: [selection, scope] } : selection,
      fields: canReadNumber ? ['id', numberField] : ['id'],
      transaction: this.transaction,
    });
    return new Map(
      rows.map((row) => {
        const id = String(row.get('id'));
        const number = canReadNumber ? row.get(numberField) : null;
        return [id, { id, number: number == null ? '—' : String(number) }];
      }),
    );
  }

  revision(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private async lockRecords(collection: 'transport_runs' | 'shipments', ids: string[]): Promise<void> {
    if (!ids.length) return;
    const rows = await this.db.getCollection(collection).model.findAll({
      where: { id: ids },
      attributes: ['id'],
      order: [['id', 'ASC']],
      transaction: this.transaction,
      lock: this.transaction.LOCK.UPDATE,
    });
    if (rows.length !== ids.length)
      throw new WorkspaceDeletionError('NOT_FOUND', 'Часть выбранных записей уже удалена. Обновите список.');
  }

  private async assertPermission(resource: string, action: string, id: string): Promise<void> {
    const permission = this.context.can?.({ resource, action });
    if (!permission)
      throw new WorkspaceDeletionError(
        'FORBIDDEN',
        action === 'destroy' && resource === 'transport_runs'
          ? 'Нет прав на удаление выбранного ТС. Удаление отменено.'
          : 'Нет прав для удаления выбранных поставок или доступа к их ТС.',
      );
    const filter = await this.permissionFilter(permission);
    const row = await this.db
      .getRepository(resource)
      .findOne({ filterByTk: id, filter, transaction: this.transaction });
    if (!row) throw new WorkspaceDeletionError('FORBIDDEN', 'Выбранная запись недоступна для этого действия.');
  }

  private async permissionFilter(permission: Permission): Promise<Filter | undefined> {
    const filter = permission.params?.filter;
    if (!filter) return;
    return (
      (await parseJsonTemplate(filter, {
        state: this.context.state,
        timezone: this.context.get('x-timezone'),
        userProvider: createUserProvider({ db: this.db, currentUser: this.context.state.currentUser }),
      })) ?? filter
    );
  }

  async assertShipmentDeletion(id: string): Promise<void> {
    await this.assertPermission('shipments', 'destroy', id);
  }
  async assertRunDeletion(id: string): Promise<void> {
    await this.assertPermission('transport_runs', 'destroy', id);
  }

  async findRunsEmptiedBy(selection: WorkspaceDeletionSelection): Promise<string[]> {
    if (!selection.runIds.length) return [];
    const rows = await this.db.sequelize.query<{ id: string }>(
      'SELECT CAST(run.id AS TEXT) AS id FROM transport_runs run WHERE run.id IN (:runIds) AND NOT EXISTS (SELECT 1 FROM transport_run_shipments link WHERE link.transport_run_id = run.id AND link.shipment_id NOT IN (:shipmentIds)) ORDER BY run.id',
      { replacements: { ...selection }, type: QueryTypes.SELECT, transaction: this.transaction },
    );
    return rows.map((row) => row.id);
  }

  async detachShipments(selection: WorkspaceDeletionSelection): Promise<void> {
    if (selection.runIds.length && selection.shipmentIds.length) {
      await this.db.getRepository('transport_run_shipments').destroy({
        filter: {
          transport_run_id: { $in: selection.runIds },
          shipment_id: { $in: selection.shipmentIds },
        },
        transaction: this.transaction,
        context: this.context,
      });
    }
  }

  async destroyShipments(ids: string[]): Promise<void> {
    await this.db
      .getRepository('shipments')
      .destroy({ filter: { id: { $in: ids } }, transaction: this.transaction, context: this.context });
  }
  async destroyRuns(ids: string[]): Promise<void> {
    await this.db
      .getRepository('transport_runs')
      .destroy({ filter: { id: { $in: ids } }, transaction: this.transaction, context: this.context });
  }
}

export class NocoBaseWorkspaceDeletion implements WorkspaceDeletionUnitOfWork {
  constructor(
    private readonly db: Database,
    private readonly context: AuthorizedContext,
  ) {}
  async run<T>(work: (session: WorkspaceDeletionSession) => Promise<T>): Promise<T> {
    return this.db.sequelize.transaction((transaction) =>
      work(new DeletionSession(this.db, this.context, transaction)),
    );
  }
}
