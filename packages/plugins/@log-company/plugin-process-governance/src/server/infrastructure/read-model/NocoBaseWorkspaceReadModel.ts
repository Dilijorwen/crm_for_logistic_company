/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { literal, type Database, type Filter, type Transaction, type Repository } from '@nocobase/database';
import type {
  WorkspacePage,
  WorkspacePageQuery,
  WorkspaceReadModel,
} from '../../application/logistics/ports/WorkspaceReadModel';
import { workspaceTripPage, type WorkspaceLink } from '../../application/logistics/WorkspaceTripPage';
import type { WorkspaceRunLink, WorkspaceProcessVehicle } from '../../../shared/workspace';
import { LOGISTICS_WORKSPACE_FIELD_SOURCES } from './LogisticsWorkspaceFields';
import {
  readProcessCardNumbers,
  readTripNumbers,
  readVehicleConnections,
} from '../persistence/nocobase/TransportTripNumbers';

const RUN_FIELDS = LOGISTICS_WORKSPACE_FIELD_SOURCES.filter((field) => field.resource === 'transport_runs').map(
  (field) => field.name,
);
const LINK_FIELDS = ['run_number', 'registration_number', 'transport_type', 'departure_city_name'] as const;

function visibleCardFilter(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(visibleCardFilter);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([field, condition]) => [
      field === 'shipment_number' ? 'process_card_number' : field,
      ['$and', '$or', '$not'].includes(field) ? visibleCardFilter(condition) : condition,
    ]),
  );
}

function json(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') return {};
  const model = value as { toJSON?(): Record<string, unknown> };
  return model.toJSON ? model.toJSON() : (value as Record<string, unknown>);
}

function workspaceLink(value: unknown): WorkspaceLink {
  const row = json(value);
  const time =
    row.run_created_at instanceof Date ? row.run_created_at.getTime() : Date.parse(String(row.run_created_at));
  return {
    runId: String(row.run_id),
    shipmentId: row.shipment_id == null ? null : String(row.shipment_id),
    createdAt: Number.isFinite(time) ? time : null,
  };
}

export class NocoBaseWorkspaceReadModel implements WorkspaceReadModel {
  constructor(private readonly db: Database) {}

  async findPage(query: WorkspacePageQuery): Promise<WorkspacePage> {
    return this.db.sequelize.transaction(async (transaction) => {
      if (this.db.sequelize.getDialect() === 'postgres') {
        await this.db.sequelize.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ', { transaction });
        // The joins in the workspace view trigger costly JIT compilation even for a single card.
        await this.db.sequelize.query('SET LOCAL jit = off', { transaction });
      }
      return this.readPage(query, transaction);
    });
  }

  private async readPage(query: WorkspacePageQuery, transaction: Transaction): Promise<WorkspacePage> {
    const repository: Repository = this.db.getRepository('logistics_work_items');
    const keyFields = ['run_id', 'shipment_id'];
    // Read only scoped edges before pagination. Load the configured columns for the page itself.
    const accessible = (
      await this.groupRows(repository, {
        filter: query.scopeFilter,
        fields: [...keyFields, 'run_created_at'],
        transaction,
      })
    ).map(workspaceLink);
    const hasUserFilter = Object.keys(query.filter).length > 0;
    const filter = hasUserFilter ? { $and: [query.scopeFilter, visibleCardFilter(query.filter)] } : query.scopeFilter;
    const matching = hasUserFilter
      ? (await this.groupRows(repository, { filter, fields: keyFields, transaction })).map(workspaceLink)
      : accessible;
    const allowed = new Set(accessible.map((link) => link.runId));
    const connections = (await readVehicleConnections(this.db, transaction, query.readReexport === true)).filter(
      (edge) => allowed.has(edge.runId) && allowed.has(edge.sourceId),
    );
    const { groups, vehicleCount, tripCount, shipmentCount, count, page, totalPage } = workspaceTripPage(
      accessible,
      matching,
      query,
      connections,
    );
    const runIds = groups.flatMap((group) => group.visible);
    const output: WorkspacePage = {
      rows: [],
      count,
      page,
      pageSize: query.pageSize,
      totalPage,
      workspace: { shipmentCount, vehicleCount, tripCount, trips: [], runTotals: {}, shipmentRuns: {} },
    };
    if (!runIds.length) return output;
    const sort = query.sort
      .filter((field) => !RUN_FIELDS.includes(field.replace(/^-/, '')))
      .map((field) => field.replace(/^(-?)shipment_number$/, '$1process_card_number'));
    if (!sort.includes('process_card_number') && !sort.includes('-process_card_number'))
      sort.push('process_card_number');
    const rows: unknown[] = await repository.find({
      transaction,
      filter: { $and: [filter, { run_id: { $in: runIds } }] } as Filter,
      fields: query.fields,
      sort,
    });
    const order = new Map(runIds.map((id, index) => [id, index]));
    output.rows = rows.map(json).sort((left, right) => {
      const leftRun = String(left.id).split(':')[0];
      const rightRun = String(right.id).split(':')[0];
      return (order.get(leftRun) || 0) - (order.get(rightRun) || 0);
    });
    if (query.shipmentEditScope && output.rows.length) {
      const editable = await this.groupRows(repository, {
        filter: { $and: [query.shipmentEditScope, { id: { $in: output.rows.map((row) => row.id) } }] },
        fields: ['id'],
        transaction,
      });
      output.workspace.editableShipmentRows = editable.map((row) => String(json(row).id));
    }
    const fields = ['run_id', 'shipment_id', ...LINK_FIELDS.filter((field) => query.fields.includes(field))];
    const scopeRunIds = groups.flatMap((group) => group.runIds);
    const links = await this.groupRows(repository, {
      filter: { $and: [query.scopeFilter, { run_id: { $in: scopeRunIds } }] },
      fields,
      transaction,
    });
    const vehicles = new Map<string, WorkspaceProcessVehicle>();
    const totals = new Map<string, Set<string>>();
    for (const row of links.map(json)) {
      const runId = String(row.run_id);
      const shipmentId = row.shipment_id == null ? null : String(row.shipment_id);
      if (!totals.has(runId)) totals.set(runId, new Set());

      const target: WorkspaceRunLink = { id: runId };
      for (const field of LINK_FIELDS) {
        const value = row[field];
        if (field === 'run_number' && value != null && Number.isSafeInteger(Number(value)))
          target.run_number = Number(value);
        else if (field !== 'run_number' && typeof value === 'string') target[field] = value;
      }
      if (!vehicles.has(runId)) vehicles.set(runId, { ...target, shipmentIds: [], sourceIds: [] });
      if (!shipmentId) continue;
      totals.get(runId)?.add(shipmentId);
      const related = output.workspace.shipmentRuns[shipmentId] || [];
      if (!related.some((link) => link.id === runId)) related.push(target);
      output.workspace.shipmentRuns[shipmentId] = related;
    }
    for (const runId of runIds) output.workspace.runTotals[runId] = totals.get(runId)?.size || 0;
    for (const edge of connections) {
      if (edge.reexport) vehicles.get(edge.runId)?.sourceIds.push(edge.sourceId);
    }
    for (const vehicle of vehicles.values()) vehicle.shipmentIds = [...(totals.get(vehicle.id) ?? [])];
    const numbers = await readTripNumbers(this.db, transaction, scopeRunIds);
    const cardNumbers = query.fields.includes('shipment_number')
      ? await readProcessCardNumbers(this.db, transaction, scopeRunIds)
      : new Map<string, number>();
    for (const row of output.rows) {
      const number = cardNumbers.get(String(row.id).split(':')[1]);
      if (number !== undefined) row.process_card_number = number;
    }
    output.workspace.trips = groups
      .filter((group) => group.shipmentCount > 0 || group.runIds.length > 1 || query.processRunId)
      .map(({ runIds, shipmentCount }) => ({
        number: numbers.get(runIds[0]),
        cardNumbers: Object.fromEntries(
          runIds
            .flatMap((id) => vehicles.get(id)?.shipmentIds ?? [])
            .flatMap((id) => {
              const number = cardNumbers.get(id);
              return number === undefined ? [] : [[id, number] as const];
            }),
        ),
        vehicles: runIds.flatMap((id) => vehicles.get(id) ?? []),
        runIds,
        shipmentCount,
      }));
    return output;
  }

  private async groupRows(
    repository: Repository,
    options: { filter: Record<string, unknown>; fields: string[]; transaction: Transaction },
  ): Promise<unknown[]> {
    const quote = (field: string) =>
      literal(this.db.sequelize.getQueryInterface().quoteIdentifiers(`logistics_work_items.${field}`));
    // Repository.find's eager loader always appends the primary key. It would split
    // a run into shipment rows and breaks GROUP BY on PostgreSQL. Keep its filter
    // parser and joins, then issue the aggregate projection through Sequelize.
    const parsed = repository.buildQueryOptions({
      ...options,
      sort: [],
      group: options.fields,
    });
    return repository.model.findAll({
      ...parsed,
      attributes: options.fields.map((field) => [quote(field), field]),
      group: options.fields.map(quote),
      order: [],
      transaction: options.transaction,
      raw: true,
      subQuery: false,
      includeIgnoreAttributes: false,
    });
  }
}
