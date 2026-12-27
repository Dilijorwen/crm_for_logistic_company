/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import actions from '@nocobase/actions';
import type { Context, Next } from '@nocobase/actions';
import type { Database, Filter, Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type { WorkspaceReadModel } from '../../application/logistics/ports/WorkspaceReadModel';
import { WORKSPACE_TRIP_FILTERS } from '../../../shared/workspace';
import { LOGISTICS_COLLECTIONS, LOGISTICS_STATUS_LABELS, LOGISTICS_STATUS_VALUES } from '../../../shared/logistics';
import { TRANSPORT_TYPES, TRANSPORT_TYPE_LABELS } from '../../../shared/transport';
import { LOGISTICS_WORKSPACE_FIELD_SOURCES } from '../../infrastructure/read-model/LogisticsWorkspaceFields';
import { workspaceCardSearchFilter } from '../../infrastructure/read-model/workspaceCardSearchFilter';
import { NocoBaseWorkspaceCellWriter } from '../../infrastructure/persistence/nocobase/NocoBaseWorkspaceCellWriter';
import { normalizeShipmentDecimal } from '../../domain/logistics/ShipmentDecimal';
import { LogisticsError } from '../../domain/logistics/LogisticsError';
import { asLogisticsHttpError } from '../logistics/LogisticsHttpError';
import {
  permitsWorkspaceField,
  workspaceScope,
  type WorkspacePermission,
} from '../../infrastructure/persistence/nocobase/workspacePermissions';

type WorkspaceContext = Context & {
  can?: (input: { resource: string; action: string }) => WorkspacePermission | null;
  permission?: { can?: WorkspacePermission; rawParams?: { filter?: unknown } };
  workspaceReadScope?: Filter;
  canReadReexport?: boolean;
  workspaceReadableFields?: ReadonlySet<string>;
};

const READ_ACTIONS = new Set(['list', 'get', 'searchCurrentCollection', 'export']);

function validCalendarDate(value: string): boolean {
  if (!/^[0-9]{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function objectFilter(value: unknown): Record<string, unknown> | undefined {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
  if (parsed === undefined || parsed === null) {
    return undefined;
  }
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('invalid filter');
  }
  return parsed as Record<string, unknown>;
}

function clientNameCondition(name: unknown) {
  return { shipment: { chinese_client: { name } } };
}

// An unmatched client in a many-to-many join cannot cancel a match on the same shipment.
async function clientNameFilters(value: unknown, db: Database, scope: Filter[]): Promise<unknown> {
  if (Array.isArray(value)) return Promise.all(value.map((item) => clientNameFilters(item, db, scope)));
  if (!value || typeof value !== 'object') return value;
  const fields: Record<string, unknown> = {};
  const clauses: Record<string, unknown>[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (key !== 'chinese_client_name') {
      fields[key] = ['$and', '$or', '$not'].includes(key) ? await clientNameFilters(item, db, scope) : item;
      continue;
    }
    clauses.push(clientNameCondition(item));
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const negative = item as Record<string, unknown>;
    const matches = [];
    for (const [operator, positive] of [
      ['$notIncludes', '$includes'],
      ['$ne', '$eq'],
      ['$notIn', '$in'],
    ]) {
      if (negative[operator] != null) matches.push(clientNameCondition({ [positive]: negative[operator] }));
    }
    if (matches.length) {
      const excluded: Model[] = await db.getRepository(LOGISTICS_COLLECTIONS.workItems).find({
        fields: ['shipment_id'],
        filter: { $and: [...scope, { $or: matches }] },
      });
      const ids = [...new Set(excluded.map((row) => row.get('shipment_id')))];
      if (ids.length) clauses.push({ shipment_id: { $notIn: ids } });
    }
  }
  if (!clauses.length) return fields;
  if (Object.keys(fields).length) clauses.push(fields);
  return { $and: clauses };
}

/** Keeps the read model within the source collections' row and field permissions. */
export class LogisticsWorkspaceActions {
  constructor(
    private readonly plugin: Plugin,
    private readonly readModel: WorkspaceReadModel,
  ) {}

  register(): void {
    this.plugin.app.resourceManager.use((context, next) => this.authorize(context as WorkspaceContext, next), {
      tag: 'logistics-workspace-access',
      after: 'acl',
    });
    this.plugin.app.resourceManager.define({
      name: LOGISTICS_COLLECTIONS.workItems,
      actions: { list: this.list, searchCurrentCollection: this.search, update: this.update },
    });
  }

  private readonly authorize = async (context: WorkspaceContext, next: Next): Promise<void> => {
    if (context.action.resourceName !== LOGISTICS_COLLECTIONS.workItems) {
      if (
        context.action.resourceName === LOGISTICS_COLLECTIONS.shipments &&
        context.action.actionName === 'list' &&
        context.action.params.workspaceCardSearch !== undefined
      ) {
        await this.filterShipmentChoices(context);
      }
      await next();
      return;
    }
    const isUpdate = context.action.actionName === 'update';
    if (!READ_ACTIONS.has(context.action.actionName) && !isUpdate) {
      context.throw(403, 'Это действие недоступно в рабочем списке.');
    }
    const runs = context.can?.({ resource: LOGISTICS_COLLECTIONS.runs, action: 'list' });
    const shipments = context.can?.({ resource: LOGISTICS_COLLECTIONS.shipments, action: 'list' });
    const workspaceReadPermission = isUpdate
      ? context.can?.({ resource: LOGISTICS_COLLECTIONS.workItems, action: 'list' })
      : context.permission?.can;
    if (!runs || !shipments || (isUpdate && !workspaceReadPermission)) {
      context.throw(403, 'Для рабочего списка требуется право просмотра ТС и карточек ДТ.');
      return;
    }
    context.canReadReexport = ['parent_runs', 'child_runs'].some((field) => permitsWorkspaceField(runs, field, 'read'));
    const allowed = new Set([
      'id',
      ...LOGISTICS_WORKSPACE_FIELD_SOURCES.filter((field) => {
        const source = field.resource === 'transport_runs' ? runs : shipments;
        return (
          permitsWorkspaceField(source, field.sourceField, 'read') &&
          (!workspaceReadPermission || permitsWorkspaceField(workspaceReadPermission, field.name, 'read'))
        );
      }).map((field) => field.name),
    ]);
    context.workspaceReadableFields = allowed;
    const sourceFilters = await this.readScope(context, runs, shipments, workspaceReadPermission);
    context.workspaceReadScope = { $and: sourceFilters };
    if (isUpdate) {
      await next();
      return;
    }
    const params = context.action.params;
    const requested = Array.isArray(params.fields) ? [...params.fields] : Array.from(allowed);
    const grouped =
      (params.workspaceGroupByRun === true || params.workspaceGroupByRun === 'true') &&
      ['list', 'searchCurrentCollection'].includes(context.action.actionName);
    if (grouped) {
      requested.push(
        'shipment_number',
        'additional_check_response_deadline',
        'additional_check_response_deadline_60_days',
        ...LOGISTICS_WORKSPACE_FIELD_SOURCES.filter((field) => field.resource === 'transport_runs').map(
          (field) => field.name,
        ),
      );
    }
    params.fields = Array.from(new Set(['id', ...requested.filter((name) => allowed.has(name))]));
    params.appends = [];
    if (context.permission?.can) {
      context.permission.can = {
        ...context.permission.can,
        params: { ...context.permission.can.params, fields: Array.from(allowed), appends: [] },
      };
    }

    let filter: Record<string, unknown> | undefined;
    try {
      // NocoBase merges role filters into the request. The grouped read model applies those scopes separately.
      const raw = grouped && workspaceReadPermission?.params?.filter ? context.permission?.rawParams : undefined;
      filter = objectFilter(raw ? raw.filter : params.filter);
      this.validateQueryFields(context, filter, allowed);
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 403) throw error;
      context.throw(400, 'Неверный формат фильтра рабочего списка.');
    }
    const requestedSort: unknown = params.sort;
    const sortFields = typeof requestedSort === 'string' ? requestedSort.split(',') : requestedSort;
    if (sortFields !== undefined && !Array.isArray(sortFields)) {
      context.throw(400, 'Неверный формат сортировки рабочего списка.');
    }
    const normalizedSort = Array.isArray(sortFields) ? sortFields : [];
    for (const sort of normalizedSort) {
      const sortField = typeof sort === 'string' ? sort.replace(/^-/, '') : '';
      if (!allowed.has(sortField)) {
        context.throw(403, 'Нет прав для сортировки по выбранному полю.');
      }
    }
    params.sort = normalizedSort;
    const conditions =
      filter && Object.keys(filter).length
        ? [await clientNameFilters(filter, context.db || this.plugin.db, sourceFilters)]
        : [];
    if (!grouped) conditions.push(...sourceFilters);
    params.filter = conditions.length ? { $and: conditions } : {};
    await next();
  };

  private async filterShipmentChoices(context: WorkspaceContext) {
    const params = context.action.params;
    const term = params.workspaceCardSearch;
    if (typeof term !== 'string' || !term.trim()) return context.throw(400, 'Укажите текст для поиска карточки ДТ.');
    const shipments = context.can?.({ resource: LOGISTICS_COLLECTIONS.shipments, action: 'list' });
    if (!shipments) return context.throw(403, 'Нет прав на просмотр карточек ДТ.');
    const runs = context.can?.({ resource: LOGISTICS_COLLECTIONS.runs, action: 'list' });
    const workspace = context.can?.({ resource: LOGISTICS_COLLECTIONS.workItems, action: 'list' });
    const available =
      runs && workspace
        ? { runs, workspace, scope: await this.readScope(context, runs, shipments, workspace) }
        : undefined;
    const search = await workspaceCardSearchFilter(context.db || this.plugin.db, term.trim(), shipments, available);
    // Keep NocoBase's shipment row scope and the caller's filters outside the search alternatives.
    const filter = objectFilter(params.filter);
    params.filter = filter ? { $and: [filter, search] } : search;
  }

  private async readScope(
    context: WorkspaceContext,
    runs: WorkspacePermission,
    shipments: WorkspacePermission,
    workspace?: WorkspacePermission | null,
  ): Promise<Filter[]> {
    const db = context.db || this.plugin.db;
    const filters: Filter[] = [];
    for (const [relation, permission] of [
      ['run', runs],
      ['shipment', shipments],
    ] as const) {
      const scope = await workspaceScope(db, context, permission);
      if (!scope) continue;
      const scoped = { [relation]: scope };
      filters.push(relation === 'shipment' ? { $or: [{ shipment_id: null }, scoped] } : scoped);
    }
    const scope = await workspaceScope(db, context, workspace);
    if (scope) filters.push(scope);
    return filters;
  }

  private readonly update = async (context: WorkspaceContext, next: Next): Promise<void> => {
    if (!context.state.currentUser) context.throw(401, 'Войдите в CRM, чтобы изменить данные.');
    if (context.method !== 'POST') context.throw(405);
    const { filterByTk: rowId, values } = context.action.params;
    if (
      typeof rowId !== 'string' ||
      !/^[1-9]\d{0,18}:(?:0|[1-9]\d{0,18})$/.test(rowId) ||
      !values ||
      typeof values !== 'object' ||
      Array.isArray(values) ||
      Object.keys(values).length !== 1
    ) {
      context.throw(400, 'Для сохранения выберите одну ячейку рабочего списка.');
      return;
    }
    const [[field, rawValue]] = Object.entries<unknown>(values);
    const source = LOGISTICS_WORKSPACE_FIELD_SOURCES.find((item) => item.name === field);
    if (!source?.edit) {
      context.throw(422, 'Это поле недоступно для редактирования в рабочем списке.');
      return;
    }
    const sourcePermission = context.can?.({ resource: source.resource, action: 'update' });
    const workspacePermission = context.permission?.can;
    if (
      !sourcePermission ||
      !context.workspaceReadableFields?.has(field) ||
      (workspacePermission && !permitsWorkspaceField(workspacePermission, field, 'update')) ||
      !permitsWorkspaceField(sourcePermission, source.sourceField, 'update')
    ) {
      context.throw(403, 'Нет прав на изменение выбранного поля.');
      return;
    }

    const value = this.cellValue(context, source.edit, rawValue);
    const db = context.db || this.plugin.db;
    const workspaceEditScope = await workspaceScope(db, context, workspacePermission);
    const sourceScope = await workspaceScope(db, context, sourcePermission);
    const result = await new NocoBaseWorkspaceCellWriter(db).update(
      {
        rowId,
        source,
        value,
        sourceScope,
        rowScope: { $and: [context.workspaceReadScope || {}, ...(workspaceEditScope ? [workspaceEditScope] : [])] },
      },
      context,
    );
    if (result === 'row-unavailable') context.throw(404, 'Строка рабочего списка недоступна. Обновите таблицу.');
    if (result === 'no-shipment') context.throw(422, 'В этой строке нет карточки ДТ.');
    if (result === 'source-forbidden') context.throw(403, 'Нет прав на изменение выбранной записи.');
    context.body = { id: rowId };
    context.status = 200;
    await next();
  };

  private cellValue(
    context: Context,
    field: NonNullable<(typeof LOGISTICS_WORKSPACE_FIELD_SOURCES)[number]['edit']>,
    value: unknown,
  ): string | number | boolean | null {
    if (value === null && !field.required) return null;
    if (field.type === 'double') {
      try {
        const amount = normalizeShipmentDecimal(value, field.label);
        if (amount !== undefined) return amount;
      } catch (error) {
        if (error instanceof LogisticsError) throw asLogisticsHttpError(error);
        throw error;
      }
    }
    if (field.type === 'boolean' && typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      if (field.choices?.includes(value)) return value;
      if (field.type === 'dateOnly' && validCalendarDate(value)) return value;
      if (!field.choices && ['text', 'string'].includes(field.type) && (!field.required || value.trim())) {
        return value;
      }
    }
    return context.throw(400, `Проверьте значение поля «${field.label}».`);
  }

  private readonly list = async (context: WorkspaceContext, next: Next): Promise<void> => {
    const params = context.action.params;
    if (params.workspaceGroupByRun !== true && params.workspaceGroupByRun !== 'true') {
      await actions.list(context, next);
      return;
    }
    const page = Number(params.page ?? 1);
    const pageSize = Number(params.pageSize ?? 20);
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 200) {
      context.throw(400, 'Неверный номер страницы или количество групп на странице.');
      return;
    }
    const tripFilter = WORKSPACE_TRIP_FILTERS.find((filter) => filter === (params.workspaceTripFilter ?? 'all'));
    const tripOrder = params.workspaceTripOrder ?? 'recent';
    if (!tripFilter || (tripOrder !== 'recent' && tripOrder !== 'oldest')) {
      context.throw(400, 'Неверный фильтр или порядок сортировки процессов.');
      return;
    }
    const anchor: unknown = params.workspaceProcessRunId;
    if (anchor !== undefined && (typeof anchor !== 'string' || !/^[1-9]\d{0,18}$/.test(anchor))) {
      context.throw(400, 'Неверный идентификатор ТС процесса.');
      return;
    }
    const workspaceUpdate = context.can?.({ resource: LOGISTICS_COLLECTIONS.workItems, action: 'update' });
    const shipmentUpdate = context.can?.({ resource: LOGISTICS_COLLECTIONS.shipments, action: 'update' });
    const editableShipmentFields = LOGISTICS_WORKSPACE_FIELD_SOURCES.filter(
      (field) =>
        field.resource === LOGISTICS_COLLECTIONS.shipments &&
        field.edit &&
        context.workspaceReadableFields?.has(field.name) &&
        workspaceUpdate &&
        permitsWorkspaceField(workspaceUpdate, field.name, 'update') &&
        shipmentUpdate &&
        permitsWorkspaceField(shipmentUpdate, field.sourceField, 'update'),
    ).map((field) => field.name);
    const editFilters: Filter[] = [];
    if (editableShipmentFields.length) {
      const db = context.db || this.plugin.db;
      const workspaceFilter = await workspaceScope(db, context, workspaceUpdate);
      const shipmentFilter = await workspaceScope(db, context, shipmentUpdate);
      if (workspaceFilter) editFilters.push(workspaceFilter);
      if (shipmentFilter) editFilters.push({ shipment: shipmentFilter });
    }
    const result = await this.readModel.findPage({
      shipmentEditScope: editFilters.length ? { $and: editFilters } : undefined,
      processRunId: typeof anchor === 'string' ? anchor : undefined,
      readReexport: context.canReadReexport,
      filter: objectFilter(params.filter) || {},
      scopeFilter: context.workspaceReadScope || {},
      fields: params.fields || ['id'],
      sort: params.sort || [],
      page,
      pageSize,
      tripOrder,
      tripFilter,
    });
    result.workspace.editableShipmentFields = editableShipmentFields;
    context.body = result;
    context.paginate = true;
    await next();
  };

  private validateQueryFields(
    context: Context,
    filter: Record<string, unknown> | undefined,
    allowed: Set<string>,
  ): void {
    for (const [key, value] of Object.entries(filter || {})) {
      if (['$and', '$or', '$not'].includes(key)) {
        const items = Array.isArray(value) ? value : [value];
        for (const item of items) this.validateQueryFields(context, objectFilter(item), allowed);
      } else if (!allowed.has(key.split('.')[0])) {
        context.throw(403, 'Нет прав для фильтрации по выбранному полю.');
      }
    }
  }

  private readonly search = async (context: WorkspaceContext, next: Next): Promise<void> => {
    const params = context.action.params;
    const term = params.searchTerm ?? params.term;
    if (typeof term !== 'string' || term.trim().length < 3 || term.trim().length > 100) {
      context.throw(400, 'Введите от 3 до 100 символов для поиска.');
      return;
    }
    let requested: unknown = params.searchFields;
    try {
      requested = typeof requested === 'string' ? JSON.parse(requested) : requested;
    } catch (error) {
      context.throw(400, 'Неверный список полей поиска.');
    }
    if (requested !== undefined && (!Array.isArray(requested) || requested.some((name) => typeof name !== 'string'))) {
      context.throw(400, 'Неверный список полей поиска.');
    }
    const fields = LOGISTICS_WORKSPACE_FIELD_SOURCES.filter(
      (field) =>
        field.searchable &&
        context.workspaceReadableFields?.has(field.name) &&
        (!Array.isArray(requested) || requested.includes(field.name)),
    );
    if (!fields.length) {
      context.throw(422, 'Нет доступных полей для поиска.');
    }
    const numberTerm = term.trim().replace(/^№\s*/, '');
    const numericValue = /^\d+(?:[.,]\d+)?$/.test(numberTerm) ? Number(numberTerm.replace(',', '.')) : null;
    const numeric = numericValue !== null && Number.isFinite(numericValue) ? numericValue : null;
    const clauses = fields.flatMap<Record<string, unknown>>((field) =>
      field.numeric
        ? numeric === null
          ? []
          : [{ [field.name]: { $eq: numeric } }]
        : [{ [field.name]: { $includes: term.trim() } }],
    );
    if (fields.some((field) => field.name === 'status')) {
      const normalizedTerm = term.trim().toLocaleLowerCase('ru-RU');
      const statuses = LOGISTICS_STATUS_VALUES.filter((value) =>
        LOGISTICS_STATUS_LABELS[value].toLocaleLowerCase('ru-RU').includes(normalizedTerm),
      );
      if (statuses.length) clauses.push({ status: { $in: statuses } });
    }
    if (fields.some((field) => field.name === 'transport_type')) {
      const types = TRANSPORT_TYPES.filter((value) =>
        TRANSPORT_TYPE_LABELS[value].toLocaleLowerCase('ru-RU').includes(term.trim().toLocaleLowerCase('ru-RU')),
      );
      if (types.length) clauses.push({ transport_type: { $in: types } });
    }
    params.filter = { $and: [params.filter || {}, { $or: clauses.length ? clauses : [{ id: null }] }] };
    delete params.searchTerm;
    delete params.term;
    delete params.searchFields;
    await this.list(context, next);
  };
}
