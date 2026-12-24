/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import type { Database, Model, Transaction } from '@nocobase/database';
import { createHash } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import type { WorkspaceDeletionRecord } from '../../../../shared/workspaceDeletion';
import {
  WorkspaceDeletionError,
  type ProcessDeletionMembers,
  type WorkspaceDeletionLink,
  type WorkspaceDeletionSession,
  type WorkspaceDeletionSelection,
  type WorkspaceDeletionUnitOfWork,
} from '../../../application/logistics/DeleteWorkspaceShipments';

import { lockTripNumbers, readProcessCardNumbers, readTripNumbers } from './TransportTripNumbers';
import { permitsWorkspaceField, workspaceScope, type WorkspacePermission } from './workspacePermissions';

type AuthorizedContext = Context & {
  can?: (request: { resource: string; action: string }) => WorkspacePermission | null;
};

interface StagedRemoval {
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

type PrepareRemoval = () => Promise<StagedRemoval | null>;

class DeletionSession implements WorkspaceDeletionSession {
  private verifyPreview = false;

  constructor(
    private readonly db: Database,
    private readonly context: AuthorizedContext,
    private readonly transaction: Transaction,
    private readonly pending: PrepareRemoval[],
  ) {}

  private async visibleWorkspaceRows(permission: WorkspacePermission, runIds: string[]) {
    const scope = await workspaceScope(this.db, this.context, permission);
    if (!scope || !runIds.length) return;
    const rows: Model[] = await this.db.getRepository('logistics_work_items').find({
      fields: ['id'],
      filter: { $and: [{ run_id: { $in: [...new Set(runIds)] } }, scope] },
      transaction: this.transaction,
    });
    return new Set(rows.map((row) => String(row.get('id'))));
  }

  async processMembers(numbers: string[], lock: boolean): Promise<ProcessDeletionMembers[]> {
    const permission = this.context.can?.({ resource: 'logistics_work_items', action: 'list' });
    if (!permission || !numbers.length || this.db.sequelize.getDialect() !== 'postgres') return [];
    if (lock) await lockTripNumbers(this.db, this.transaction);
    const rows = await this.db.sequelize.query<{ number: string; run: string; card: string | null }>(
      `SELECT p.trip_number::text AS number, p.transport_run_id::text AS run, s.shipment_id::text AS card
       FROM logistics_trip_memberships p
       LEFT JOIN transport_run_shipments s ON p.transport_run_id = s.transport_run_id
       WHERE p.trip_number IN (:numbers)
       ORDER BY p.trip_number, p.transport_run_id, s.shipment_id`,
      { replacements: { numbers }, transaction: this.transaction, type: QueryTypes.SELECT },
    );
    const ids = await this.visibleWorkspaceRows(
      permission,
      rows.map(({ run }) => run),
    );
    const hidden = new Set<string>();
    if (ids) {
      for (const { number, run, card } of rows) {
        if (!ids.has(`${run}:${card ?? 0}`)) hidden.add(number);
      }
    }
    const groups = new Map<string, { runs: Set<string>; cards: Set<string> }>();
    for (const { number, run, card } of rows) {
      if (hidden.has(number)) continue;
      const group = groups.get(number) ?? { runs: new Set<string>(), cards: new Set<string>() };
      group.runs.add(run);
      if (card) group.cards.add(card);
      groups.set(number, group);
    }
    return [...groups].map(([number, group]) => ({
      number,
      runIds: [...group.runs],
      shipmentIds: [...group.cards],
    }));
  }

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
    this.verifyPreview = verifyPreview;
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
    links: WorkspaceDeletionLink[] = [],
  ): Promise<Map<string, WorkspaceDeletionRecord>> {
    if (!ids.length) return new Map();
    const [resource, numberField] =
      kind === 'run' ? ['transport_runs', 'registration_number_input'] : ['shipments', 'shipment_number'];
    const permission = this.context.can?.({ resource, action });
    if (!permission) return new Map();
    const scope = await workspaceScope(this.db, this.context, permission);
    const selection = { id: { $in: ids } };
    const canReadNumber = action === 'list' && permitsWorkspaceField(permission, numberField, 'read');
    const rows: Model[] = await this.db.getRepository(resource).find({
      filter: scope ? { $and: [selection, scope] } : selection,
      fields: canReadNumber && this.db.getCollection(resource).hasField(numberField) ? ['id', numberField] : ['id'],
      transaction: this.transaction,
    });
    const workspace =
      canReadNumber && kind === 'shipment' && links.length && this.db.sequelize.getDialect() === 'postgres'
        ? this.context.can?.({ resource: 'logistics_work_items', action: 'list' })
        : null;
    const linked = new Set(links.map((link) => link.shipmentId));
    const owner = new Map<string, string>();
    if (workspace && permitsWorkspaceField(workspace, numberField, 'read')) {
      const visible = await this.visibleWorkspaceRows(
        workspace,
        links.map((link) => link.runId),
      );
      for (const { runId, shipmentId } of links) {
        if (!visible || visible.has(`${runId}:${shipmentId}`)) owner.set(shipmentId, runId);
      }
    }
    const owners = [...new Set(rows.flatMap((row) => owner.get(String(row.get('id'))) ?? []))];
    const tripNumbers = owners.length
      ? await readTripNumbers(this.db, this.transaction, owners)
      : new Map<string, number>();
    const cardNumbers = owners.length
      ? await readProcessCardNumbers(this.db, this.transaction, owners)
      : new Map<string, number>();
    return new Map<string, WorkspaceDeletionRecord>(
      rows.map((row) => {
        const id = String(row.get('id'));
        const localNumber = cardNumbers.get(id);
        const process = tripNumbers.get(owner.get(id) ?? '');
        if (process && localNumber) return [id, { id, number: String(localNumber), processNumber: String(process) }];
        const number = canReadNumber && !(workspace && linked.has(id)) ? row.get(numberField) : null;
        return [id, { id, number: number == null ? '—' : String(number) }];
      }),
    );
  }

  async documentRevision({ runIds, shipmentIds }: WorkspaceDeletionSelection): Promise<string | null | undefined> {
    let revision: string | null = null;
    const handled = await this.db.emitAsync('logistics.workspaceDocumentRevision', {
      runIds,
      shipmentIds,
      lock: this.verifyPreview,
      transaction: this.transaction,
      setRevision(value: string | null) {
        revision = value;
      },
    });
    return handled ? revision : undefined;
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
    const filter = await workspaceScope(this.db, this.context, permission);
    const row = await this.db
      .getRepository(resource)
      .findOne({ filterByTk: id, filter, transaction: this.transaction });
    if (!row) throw new WorkspaceDeletionError('FORBIDDEN', 'Выбранная запись недоступна для этого действия.');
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

  private async destroy(resource: 'shipments' | 'transport_runs', ids: string[]) {
    await this.db.getRepository(resource).destroy({
      filter: { id: { $in: ids } },
      transaction: this.transaction,
      context: this.context,
      // Only a server-side callback can opt a confirmed selection into shared-file cleanup.
      ...(this.verifyPreview && { deferWorkspaceRemoval: (prepare: PrepareRemoval) => this.pending.push(prepare) }),
    });
  }

  async destroyShipments(ids: string[]): Promise<void> {
    await this.destroy('shipments', ids);
  }

  async destroyRuns(ids: string[]): Promise<void> {
    await this.destroy('transport_runs', ids);
  }
}

export class NocoBaseWorkspaceDeletion implements WorkspaceDeletionUnitOfWork {
  constructor(
    private readonly db: Database,
    private readonly context: AuthorizedContext,
  ) {}
  async run<T>(work: (session: WorkspaceDeletionSession) => Promise<T>): Promise<T> {
    const pending: PrepareRemoval[] = [];
    const staged: StagedRemoval[] = [];
    let result: T;
    try {
      result = await this.db.sequelize.transaction(async (transaction) => {
        const value = await work(new DeletionSession(this.db, this.context, transaction, pending));
        // Destroy hooks may run concurrently. Stage only once every database operation succeeded.
        for (const prepare of pending) {
          const change = await prepare();
          if (change) staged.push(change);
        }
        return value;
      });
    } catch (error) {
      await this.finish(staged.reverse(), 'rollback');
      throw error;
    }
    await this.finish(staged, 'commit');
    return result;
  }

  private async finish(changes: StagedRemoval[], operation: 'commit' | 'rollback') {
    for (const change of changes) {
      try {
        await change[operation]();
      } catch (error) {
        this.db.logger.error('[logistics-workspace] Failed to finalize document removal', { operation, error });
      }
    }
  }
}
