/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import type { Filter, Model } from '@nocobase/database';
import {
  workspaceScope,
  type WorkspacePermission,
} from '../../infrastructure/persistence/nocobase/workspacePermissions';
import type { Plugin } from '@nocobase/server';
import { requireShipmentChineseClients } from '../../domain/logistics/ShipmentChineseClients';
import { asLogisticsHttpError, logisticsErrorStatus, runShipmentConflict } from '../logistics/LogisticsHttpError';
import { ValidateRunParents } from '../../application/logistics/ValidateRunParents';
import { ValidateShipmentDeletion } from '../../application/logistics/ValidateShipmentDeletion';
import type { LogisticsRepository } from '../../application/logistics/ports/LogisticsRepository';
import { LogisticsError } from '../../domain/logistics/LogisticsError';
import {
  extractIdentifier,
  normalizeIdentifiers,
  uniqueIdentifiers,
  type EntityId,
} from '../../domain/shared/Identifiers';
import { asRecord, httpError, type ResourceAction } from '../actionValues';
import { parentLinks, parentSelection } from './parentLinks';
import { LOGISTICS_COLLECTIONS, SHIPMENT_REFERENCE_FIELDS } from '../../../shared/logistics';
import {
  WORKSPACE_CARGO_ORDER_IDS,
  WORKSPACE_CARGO_ORDERS,
  WORKSPACE_ATTACHED_SHIPMENT_IDS_FIELD,
  WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD,
  WORKSPACE_SHIPMENT_DOCUMENTS,
} from '../../../shared/workspace';
import { runShipmentIds } from '../../infrastructure/persistence/nocobase/runShipmentIds';
import { creatingProcess, processAnchor, runShipmentSnapshot } from '../processAnchor';

interface ActionContext {
  throw?: (status: number, message: string) => never;
  can?: (input: { resource: string; action: string }) => WorkspacePermission | null;
  state?: Context['state'];
  get?: (header: string) => string;
  action?: ResourceAction;
}

const RUN_SHIPMENTS_FIELD = 'shipments';
const cargoFields = [WORKSPACE_CARGO_ORDER_IDS, WORKSPACE_CARGO_ORDERS];

function shipmentLinkIds(input: unknown, error: string): Set<string> {
  if (input == null) return new Set();
  if (
    !Array.isArray(input) ||
    input.some((id) => !['number', 'string'].includes(typeof id) || !/^[1-9]\d*$/.test(String(id)))
  ) {
    throw httpError(400, error);
  }
  return new Set(input.map(String));
}

export class LogisticsPreActions {
  constructor(
    private readonly plugin: Plugin,
    private readonly repository: LogisticsRepository,
    private readonly validateRunParents: ValidateRunParents,
    private readonly validateShipmentDeletion: ValidateShipmentDeletion,
  ) {}

  register(): void {
    this.plugin.app.resourcer.registerPreActionHandler(`${LOGISTICS_COLLECTIONS.runs}:create`, this.runAction);
    this.plugin.app.resourcer.registerPreActionHandler(`${LOGISTICS_COLLECTIONS.runs}:update`, this.runAction);
    for (const resource of [LOGISTICS_COLLECTIONS.shipments, `${LOGISTICS_COLLECTIONS.runs}.shipments`]) {
      this.plugin.app.resourcer.registerPreActionHandler(`${resource}:create`, this.shipmentWrite);
      this.plugin.app.resourcer.registerPreActionHandler(`${resource}:update`, this.shipmentWrite);
    }
    for (const action of ['add', 'set', 'remove']) {
      this.plugin.app.resourcer.registerPreActionHandler(
        `${LOGISTICS_COLLECTIONS.runs}.parent_runs:${action}`,
        this.parentRelation,
      );
    }
    for (const action of ['create', 'update']) {
      this.plugin.app.resourcer.registerPreActionHandler(
        `${LOGISTICS_COLLECTIONS.runParents}:${action}`,
        this.parentLink,
      );
    }
    this.plugin.app.resourcer.registerPreActionHandler(
      `${LOGISTICS_COLLECTIONS.shipments}:destroy`,
      this.shipmentDestroy,
    );
    for (const collection of [LOGISTICS_COLLECTIONS.runHistory, LOGISTICS_COLLECTIONS.shipmentHistory]) {
      for (const action of ['create', 'update', 'destroy']) {
        this.plugin.app.resourcer.registerPreActionHandler(`${collection}:${action}`, this.denyHistoryWrite);
      }
    }
  }

  private readonly runAction = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    await this.mapErrors(context, async () => {
      const params = context.action?.params;
      const unified = params?.workspaceUnified === true || params?.workspaceUnified === 'true';
      let joinId: string | undefined;
      if (unified && context.action?.actionName === 'create' && params?.workspaceJoinRunId !== undefined) {
        const anchor = String(params.workspaceJoinRunId);
        if (typeof params.workspaceJoinRunId !== 'string' || !/^[1-9]\d{0,18}$/.test(anchor))
          throw httpError(400, 'Некорректное ТС процесса.');
        await this.checkProcessAnchor(context, anchor);
        joinId = anchor;
      }
      const saveRun = () => (joinId ? processAnchor.run(joinId, next) : next());
      if (params && unified && context.action?.actionName === 'create' && Array.isArray(params.values)) {
        const rows = params.values;
        if (!rows.length || rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row) || 'id' in row))
          throw httpError(400, 'Некорректный список новых ТС.');
        const prepared: unknown[] = [];
        for (const row of rows) {
          params.values = row;
          await this.prepareRun(context, true, async () => {
            prepared.push(params.values);
          });
        }
        if (prepared.length !== rows.length) throw httpError(403, 'Нет прав на создание ТС.');
        params.values = prepared;
        if (joinId) await saveRun();
        else await creatingProcess.run({}, next);
        return;
      }
      await this.prepareRun(context, unified, saveRun);
    });
  };

  private async prepareRun(context: ActionContext, unified: boolean, saveRun: () => Promise<unknown>) {
    const params = context.action?.params;
    const values = asRecord(params?.values);
    const updatingForm = unified && context.action?.actionName === 'update';
    if (updatingForm && Array.isArray(params?.values)) {
      throw httpError(400, 'Сохраняйте изменения каждого ТС отдельно.');
    }
    if (updatingForm && Object.prototype.hasOwnProperty.call(values, RUN_SHIPMENTS_FIELD)) {
      const runId = params?.filterByTk;
      if (
        !['number', 'string', 'bigint'].includes(typeof runId) ||
        (typeof runId === 'number' && !Number.isSafeInteger(runId)) ||
        !/^[1-9]\d{0,18}$/.test(String(runId))
      ) {
        throw httpError(400, 'Для сохранения связей выберите одно ТС.');
      }
      if (
        !params ||
        !Array.isArray(params.updateAssociationValues) ||
        !params.updateAssociationValues.includes(RUN_SHIPMENTS_FIELD)
      ) {
        throw httpError(400, 'Сохраните связи карточек ДТ вместе с ТС.');
      }
    }
    const attachedIds = shipmentLinkIds(
      updatingForm ? values[WORKSPACE_ATTACHED_SHIPMENT_IDS_FIELD] : undefined,
      'Не удалось определить карточку ДТ для привязки.',
    );
    const detachedIds = shipmentLinkIds(
      updatingForm ? values[WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD] : undefined,
      'Не удалось определить карточку ДТ для отвязки.',
    );
    delete values[WORKSPACE_ATTACHED_SHIPMENT_IDS_FIELD];
    delete values[WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD];
    if (unified && params) {
      this.normalizeUnifiedShipments(params, values);
    } else {
      this.normalizeRunShipmentReferences(params, values);
    }
    if (Object.prototype.hasOwnProperty.call(values, 'parent_runs')) {
      const runId =
        context.action?.actionName === 'create' ? extractIdentifier(values.id) : this.actionIdentifier(context);
      await this.validateRunParents.execute({
        runId,
        parentIds: normalizeIdentifiers(values.parent_runs),
      });
    }
    const associations = params?.updateAssociationValues;
    if (params && Array.isArray(associations) && associations.includes('shipments')) {
      // A resource-specific pre-action takes precedence over NocoBase's generic
      // pre-action. Explicitly run the registered native association ACL before write.
      const manager = this.plugin.app.resourcer;
      const handlers = manager.getRegisteredPreActionHandlers('', context.action?.actionName || '');
      if (!handlers.length) throw httpError(403, 'Недоступна проверка прав на изменение карточек ДТ.');
      const shipmentRows =
        unified && Array.isArray(values.shipments) ? await this.prepareShipmentAclRows(context, values.shipments) : [];
      if (shipmentRows.length) {
        // NocoBase may remove the primary key from a permitted patch as a non-editable field.
        // Keep the result of each association check in its own array slot to retain its identity.
        params.values = [{ ...values, shipments: [] }, ...shipmentRows.map((row) => ({ shipments: [row] }))];
      }
      const preserveLinks = async () => {
        if (shipmentRows.length) this.restoreShipmentIdentities(params, shipmentRows);
        const snapshot = await this.preserveRunShipmentLinks(context, detachedIds, attachedIds);
        if (snapshot) await runShipmentSnapshot.run(snapshot, saveRun);
        else await saveRun();
      };
      const proceed = handlers.reduceRight<typeof preserveLinks>(
        (downstream, handler) => () => handler(context as Parameters<typeof handler>[0], downstream),
        preserveLinks,
      );
      await proceed();
      return;
    }
    await saveRun();
  }

  private async checkProcessAnchor(context: ActionContext, anchor: string) {
    const scopes: Filter[] = [{ id: anchor }];
    for (const action of ['list', 'update']) {
      const permission = context.can?.({ resource: LOGISTICS_COLLECTIONS.runs, action });
      if (!permission) throw httpError(403, 'Недостаточно прав для добавления ТС в процесс.');
      const scope = await workspaceScope(this.plugin.db, context, permission);
      if (scope) scopes.push(scope);
    }
    const row = await this.plugin.db
      .getRepository(LOGISTICS_COLLECTIONS.runs)
      .findOne({ fields: ['id'], filter: { $and: scopes } });
    if (!row) throw httpError(404, 'ТС процесса недоступно.');
  }

  private async prepareShipmentAclRows(context: ActionContext, rows: unknown[]): Promise<unknown[]> {
    const ids = uniqueIdentifiers(rows);
    if (!ids.length) return rows;
    if (ids.some((id) => !/^[1-9]\d*$/.test(String(id)))) {
      throw httpError(400, 'Не удалось определить выбранную карточку ДТ.');
    }
    const permission = context.can?.({ resource: LOGISTICS_COLLECTIONS.shipments, action: 'list' });
    if (context.can && !permission) {
      throw httpError(403, 'Нет прав на просмотр выбранных карточек ДТ.');
    }
    const scope = await workspaceScope(this.plugin.db, context, permission);
    const selected = { id: { $in: ids } };
    const records = await this.plugin.db.getRepository('shipments').find({
      filter: scope ? { $and: [scope, selected] } : selected,
      fields: ['id'],
    });
    const storedIds = new Map<string, EntityId>();
    for (const record of records as Model[]) {
      const id = extractIdentifier(record.get('id'));
      if (id !== null) storedIds.set(String(id), id);
    }
    return rows.map((row) => {
      const id = extractIdentifier(row);
      if (id === null) return row;
      const stored = storedIds.get(String(id));
      if (stored == null) throw httpError(400, 'Одна из выбранных карточек ДТ больше недоступна.');
      return { ...asRecord(row), id: stored };
    });
  }

  private restoreShipmentIdentities(params: Record<string, unknown>, submittedRows: unknown[]): void {
    if (!Array.isArray(params.values) || params.values.length !== submittedRows.length + 1) {
      throw httpError(400, 'Не удалось проверить сохранение карточек ДТ.');
    }
    const [main, ...checkedRows] = params.values;
    const run = asRecord(main);
    if (!Array.isArray(run.shipments)) {
      throw httpError(403, 'Нет прав на изменение карточек ДТ ТС.');
    }
    run.shipments = checkedRows.map((checked, index) => {
      const { shipments } = asRecord(checked);
      if (!Array.isArray(shipments) || shipments[0] == null) {
        throw httpError(403, 'Нет прав на сохранение одной из карточек ДТ ТС.');
      }
      // These commands have separate permissions. Restore only the payload for this exact ACL-checked row.
      const submitted = asRecord(submittedRows[index]);
      const row = { ...asRecord(shipments[0]) };
      for (const field of cargoFields) if (submitted[field] !== undefined) row[field] = submitted[field];
      const id = extractIdentifier(submittedRows[index]);
      if (id === null) {
        const documents = submitted[WORKSPACE_SHIPMENT_DOCUMENTS];
        return documents === undefined ? row : { ...row, [WORKSPACE_SHIPMENT_DOCUMENTS]: documents };
      }
      const { id: checkedId, ...edits } = row;
      return Object.keys(edits).length ? { ...edits, id } : id;
    });
    params.values = run;
  }

  private async preserveRunShipmentLinks(
    context: ActionContext,
    detachedIds: ReadonlySet<string>,
    attachedIds: ReadonlySet<string>,
  ) {
    if (context.action?.actionName !== 'update') return;
    const runId = this.actionIdentifier(context);
    const values = asRecord(context.action.params?.values);
    if (runId === null || !Array.isArray(values.shipments)) return;
    const existing = await runShipmentIds(this.plugin.db, runId);
    if (!existing) throw runShipmentConflict();
    const submitted = new Set(normalizeIdentifiers(values.shipments).map(String));
    for (const id of submitted) {
      if (!existing.has(id) && !attachedIds.has(id)) throw runShipmentConflict();
    }
    for (const id of existing) {
      if (!submitted.has(id) && !detachedIds.has(id)) values.shipments.push(id);
    }
    return { runId: String(runId), shipmentIds: existing };
  }

  private normalizeUnifiedShipments(params: Record<string, unknown>, values: Record<string, unknown>): void {
    const hasCargo =
      Array.isArray(values.shipments) &&
      values.shipments.some((row) => cargoFields.some((key) => key in asRecord(row)));
    if (!Array.isArray(params.updateAssociationValues) || !params.updateAssociationValues.includes('shipments')) {
      if (hasCargo) throw httpError(400, 'Для привязки заказов сохраните карточки ДТ вместе с ТС.');
      this.normalizeRunShipmentReferences(params, values);
      return;
    }
    // Native association ACL checks each shipment's fields and record scope. Keep this
    // editor one level deep so reference pickers cannot write into other collections.
    params.updateAssociationValues = ['shipments'];
    if (!Array.isArray(values.shipments)) {
      delete values.shipments;
      return;
    }
    if (hasCargo) {
      // NocoBase combines duplicate association rows, which would discard one row's orders.
      const ids = values.shipments
        .map((row) => extractIdentifier(row))
        .filter((id) => id !== null)
        .map(String);
      if (ids.length !== new Set(ids).size) {
        throw httpError(400, 'Карточка ДТ указана у ТС несколько раз. Проверьте привязку заказов.');
      }
    }
    const scalarFields = this.plugin.db
      .getCollection('shipments')
      .getFields()
      .filter((field) => !field.target && !field.options.isForeignKey)
      .map((field) => field.name)
      .filter((name) => !['id', 'shipment_number', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy'].includes(name));
    const editableFields = new Set<string>(['id', ...scalarFields, ...SHIPMENT_REFERENCE_FIELDS, ...cargoFields]);
    values.shipments = values.shipments
      .filter((item) => item != null)
      .map((item) => {
        if (typeof item === 'string' || typeof item === 'number') return item;
        const shipment = Object.fromEntries(Object.entries(asRecord(item)).filter(([key]) => editableFields.has(key)));
        const documents = asRecord(item)[WORKSPACE_SHIPMENT_DOCUMENTS];
        if (documents !== undefined && extractIdentifier(shipment) === null) {
          shipment[WORKSPACE_SHIPMENT_DOCUMENTS] = documents;
        }
        for (const field of SHIPMENT_REFERENCE_FIELDS) {
          const value = shipment[field];
          if (value == null) continue;
          if (field === 'chinese_client') {
            try {
              shipment[field] = requireShipmentChineseClients(value);
            } catch (error) {
              if (error instanceof LogisticsError) throw asLogisticsHttpError(error);
              throw error;
            }
            continue;
          }
          const id = extractIdentifier(value);
          if (id === null) throw httpError(400, 'Не удалось определить выбранное значение карточки ДТ.');
          shipment[field] = id;
        }
        return shipment;
      })
      .filter((item) => typeof item !== 'object' || Object.keys(item).length);
  }

  private normalizeRunShipmentReferences(
    params: Record<string, unknown> | undefined,
    values: Record<string, unknown>,
  ): void {
    if (!params) {
      return;
    }

    if (Object.prototype.hasOwnProperty.call(values, RUN_SHIPMENTS_FIELD)) {
      const rawShipments = values[RUN_SHIPMENTS_FIELD];
      const shipmentIds = uniqueIdentifiers(normalizeIdentifiers(rawShipments));
      const explicitlyCleared = rawShipments === null || (Array.isArray(rawShipments) && rawShipments.length === 0);

      if (shipmentIds.length > 0 || explicitlyCleared) {
        values[RUN_SHIPMENTS_FIELD] = shipmentIds;
      } else {
        delete values[RUN_SHIPMENTS_FIELD];
      }
    }

    if (Array.isArray(params.updateAssociationValues)) {
      params.updateAssociationValues = params.updateAssociationValues.filter(
        (value): value is string =>
          typeof value === 'string' && value !== RUN_SHIPMENTS_FIELD && !value.startsWith(`${RUN_SHIPMENTS_FIELD}.`),
      );
    }
  }

  private readonly parentRelation = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    await this.mapErrors(context, async () => {
      const selection = await parentSelection(context.action, (id) => this.repository.getRunParentIds(id));
      if (selection) {
        await this.validateRunParents.execute({ runId: selection.childId, parentIds: selection.parentIds });
      }
      await next();
    });
  };

  private readonly parentLink = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    await this.mapErrors(context, async () => {
      for (const { childId, parentIds } of parentLinks(context.action?.params?.values, 'run')) {
        await this.validateRunParents.execute({ runId: childId, parentIds });
      }
      await next();
    });
  };

  private readonly shipmentDestroy = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    await this.mapErrors(context, async () => {
      const shipmentId = this.actionIdentifier(context);
      if (shipmentId !== null) {
        await this.validateShipmentDeletion.execute(shipmentId);
      }
      await next();
    });
  };

  private readonly shipmentWrite = async (context: ActionContext, next: () => Promise<unknown>): Promise<void> => {
    const params = context.action?.params;
    if (!params) {
      await next();
      return;
    }

    const rawValues = params.values;
    const rows = Array.isArray(rawValues) ? rawValues : [rawValues];
    for (const rawRow of rows) {
      const values = asRecord(rawRow);
      if (Object.prototype.hasOwnProperty.call(values, 'runs')) {
        const rawRuns = values.runs;
        const runs = rawRuns === null ? [] : Array.isArray(rawRuns) ? rawRuns : [rawRuns];
        if (runs.some((run) => extractIdentifier(run) === null)) {
          const message = 'Не удалось определить ТС карточки ДТ. Выберите ТС и повторите сохранение.';
          if (context.throw) context.throw(400, message);
          throw httpError(400, message);
        }
        values.runs = uniqueIdentifiers(runs);
      }
      for (const field of SHIPMENT_REFERENCE_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(values, field)) {
          continue;
        }
        const value = values[field];
        if (field === 'chinese_client') {
          if (
            context.action?.actionName === 'update' &&
            value !== null &&
            !Array.isArray(value) &&
            extractIdentifier(value) === null
          ) {
            delete values[field];
            continue;
          }
          try {
            values[field] = requireShipmentChineseClients(value);
          } catch (error) {
            if (error instanceof LogisticsError) throw asLogisticsHttpError(error);
            throw error;
          }
          continue;
        }
        if (value === null) {
          continue;
        }
        const identifier = extractIdentifier(value);
        if (identifier !== null) {
          values[field] = identifier;
        } else if (context.action?.actionName === 'update') {
          delete values[field];
        }
      }
    }

    if (Array.isArray(params.updateAssociationValues)) {
      params.updateAssociationValues = params.updateAssociationValues.filter(
        (value): value is string =>
          typeof value === 'string' &&
          value !== 'runs' &&
          !value.startsWith('runs.') &&
          !SHIPMENT_REFERENCE_FIELDS.some((field) => value === field || value.startsWith(`${field}.`)),
      );
    }
    await next();
  };

  private readonly denyHistoryWrite = async (context: ActionContext): Promise<void> => {
    const message = 'История создаётся автоматически и недоступна для ручного изменения.';
    if (context.throw) {
      context.throw(403, message);
    }
    throw httpError(403, message);
  };

  private actionIdentifier(context: ActionContext): EntityId | null {
    return extractIdentifier(
      context.action?.params?.filterByTk ?? context.action?.params?.resourceIndex ?? context.action?.sourceId,
    );
  }

  private async mapErrors(context: ActionContext, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (error instanceof LogisticsError) {
        const status = logisticsErrorStatus(error);
        if (context.throw) {
          context.throw(status, error.message);
        }
        throw httpError(status, error.message);
      }
      throw error;
    }
  }
}
