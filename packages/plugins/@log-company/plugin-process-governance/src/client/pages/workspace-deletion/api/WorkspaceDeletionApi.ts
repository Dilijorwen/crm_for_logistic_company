/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { TRANSPORT_TYPE_LABELS, type TransportType } from '../../../../shared/transport';
import type { WorkspaceRow, WorkspaceTrip } from '../../../../shared/workspace';
import { workspaceRecordIds } from '../../../shared/lib';
import {
  WORKSPACE_DELETION_LIMIT,
  type WorkspaceDeletionAvailability,
  type WorkspaceDeletionRecord,
  type WorkspaceDeletionBlockReason,
  type WorkspaceDeletionInput,
} from '../../../../shared/workspaceDeletion';
import {
  deleteWorkspaceSelection,
  loadDeletionAvailability,
  previewWorkspaceDeletion,
} from '../../../entities/workspace-deletion';

type WireRow = Record<string, unknown> & { id: string | number };
export interface DeletionShipment extends WorkspaceDeletionRecord {
  client: string;
  invoice: string;
  declaration: string;
  application: string;
  blockReason: WorkspaceDeletionBlockReason | null;
}
export interface DeletionRun extends WorkspaceDeletionRecord {
  transport: string;
  cardNumbers?: Record<string, number>;
  managers: string;
  declarants: string;
  blockReason: WorkspaceDeletionBlockReason | null;
}
export interface DeletionProcess extends WorkspaceDeletionRecord {
  runs: DeletionRun[];
  shipments: WorkspaceDeletionRecord[];
  blockReason: WorkspaceDeletionBlockReason | null;
}

export interface DeletionGroup {
  process?: DeletionProcess;
  runs: DeletionRun[];
}

export interface DeletionPage<T> {
  rows: T[];
  total: number;
}

export const deletionPageSize = 9;
const shipmentFields = [
  'id',
  'shipment_number',
  'chinese_client',
  'invoice_number',
  'declaration_number',
  'application_number',
];

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) || '—' : '—';
}

function names(values: unknown, title: (value: Record<string, unknown>) => unknown): string {
  const entries = Array.isArray(values) ? values : [values];
  const labels = entries
    .filter((value): value is Record<string, unknown> => value !== null && typeof value === 'object')
    .map((value) => text(title(value)))
    .filter((value) => value !== '—');
  return labels.join(', ') || '—';
}

function shipment(row: WireRow, blockReason: DeletionShipment['blockReason'], run?: DeletionRun): DeletionShipment {
  return {
    id: String(row.id),
    number: text(run?.processNumber ? run.cardNumbers?.[String(row.id)] : row.shipment_number),
    processNumber: run?.processNumber,
    client: names(row.chinese_client, (client) => client.name),
    invoice: text(row.invoice_number),
    declaration: text(row.declaration_number),
    application: text(row.application_number),
    blockReason,
  };
}

function reasonFor(id: string, reasons: Record<string, WorkspaceDeletionBlockReason | null>) {
  return Object.prototype.hasOwnProperty.call(reasons, id) ? reasons[id] : 'notFound';
}

export class WorkspaceDeletionApi {
  constructor(private readonly api: APIClient) {}

  async groups(page: number, canReadProcesses: boolean): Promise<DeletionPage<DeletionGroup>> {
    if (!canReadProcesses) return this.runs(page);
    const response = await this.api.resource('logistics_work_items').list({
      workspaceGroupByRun: true,
      page,
      pageSize: deletionPageSize,
      fields: [
        'id',
        'registration_number',
        'manager_name',
        'manager_names',
        'declarant_name',
        'declarant_names',
        'transport_type',
        'shipment_number',
      ],
    });
    const { data, meta } = response.data as {
      data: WorkspaceRow[];
      meta: { count: number; workspace: { trips: WorkspaceTrip[] } };
    };
    const byRun = new Map<string, WorkspaceRow>();
    for (const row of data) {
      const ids = workspaceRecordIds(row.id);
      if (ids) byRun.set(ids.runId, row);
    }
    const trips = new Map<string, WorkspaceTrip>();
    const processCards = new Map<string, Map<string, WorkspaceDeletionRecord>>();
    for (const trip of meta.workspace.trips) {
      if (!trip.number) continue;
      // Re-export permissions may split a single process into several visible groups.
      const processNumber = String(trip.number);
      const cards = processCards.get(processNumber) ?? new Map<string, WorkspaceDeletionRecord>();
      for (const vehicle of trip.vehicles ?? []) {
        if (!byRun.has(vehicle.id)) continue;
        for (const id of vehicle.shipmentIds) {
          cards.set(id, { id, number: text(trip.cardNumbers?.[id]), processNumber });
        }
      }
      processCards.set(processNumber, cards);
      for (const id of trip.runIds) trips.set(id, trip);
    }
    const ids = [...byRun.keys()];
    const reasons: Record<string, WorkspaceDeletionBlockReason | null> = {};
    let processes: Record<string, WorkspaceDeletionBlockReason | null> = {};
    let processSizes: WorkspaceDeletionAvailability['processSizes'];
    for (let offset = 0; offset < ids.length; offset += WORKSPACE_DELETION_LIMIT) {
      const availability = await loadDeletionAvailability(this.api, {
        runIds: ids.slice(offset, offset + WORKSPACE_DELETION_LIMIT),
        shipmentIds: [],
        ...(offset === 0 && processCards.size && { processNumbers: [...processCards.keys()] }),
      });
      Object.assign(reasons, availability.runs);
      if (availability.processes) processes = availability.processes;
      if (availability.processSizes) processSizes = availability.processSizes;
    }
    const groups = new Map<string, DeletionGroup>();
    for (const [id, row] of byRun) {
      const trip = trips.get(id);
      const processNumber = trip?.number ? String(trip.number) : undefined;
      const key = processNumber ?? 'run-' + id;
      let group = groups.get(key);
      if (!group) {
        group = { runs: [] };
        if (trip && processNumber) {
          group.process = {
            id: processNumber,
            number: processNumber,
            runs: group.runs,
            shipments: Array.from(processCards.get(processNumber)?.values() ?? []),
            blockReason: reasonFor(processNumber, processes),
          };
        }
        groups.set(key, group);
      }
      group.runs.push({
        id,
        number: text(row.registration_number),
        transport: TRANSPORT_TYPE_LABELS[row.transport_type as TransportType] ?? text(row.transport_type),
        managers: text([row.manager_name, row.manager_names].filter(Boolean).join(', ')),
        declarants: text([row.declarant_name, row.declarant_names].filter(Boolean).join(', ')),
        blockReason: reasonFor(id, reasons),
        processNumber,
        cardNumbers: trip?.cardNumbers,
      });
    }
    for (const { process } of groups.values()) {
      if (!process || process.blockReason) continue;
      const size = processSizes?.[process.number];
      if (!size || size.runs !== process.runs.length || size.shipments !== process.shipments.length) {
        process.blockReason = 'partialProcess';
      }
    }
    return { rows: [...groups.values()], total: Number(meta.count) };
  }

  private async runs(page: number): Promise<DeletionPage<DeletionGroup>> {
    const { data } = await this.api.resource('transport_runs').list({
      page,
      pageSize: deletionPageSize,
      sort: ['-run_number', '-id'],
      appends: ['manager', 'managers', 'declarant', 'declarants'],
      fields: ['id', 'transport_type', 'registration_number_input', 'manager', 'managers', 'declarant', 'declarants'],
    });
    const result: WireRow[] = data.data;
    if (!result.length) return { rows: [], total: Number(data.meta?.count ?? 0) };
    const availability = await loadDeletionAvailability(this.api, {
      runIds: result.map((row) => String(row.id)),
      shipmentIds: [],
    });
    const rows = result.map((row) => ({
      id: String(row.id),
      number: text(row.registration_number_input),
      transport: TRANSPORT_TYPE_LABELS[row.transport_type as TransportType] ?? text(row.transport_type),
      managers: names([row.manager, row.managers].flat(), (person) => person.nickname || person.username),
      declarants: names([row.declarant, row.declarants].flat(), (person) => person.nickname || person.username),
      blockReason: reasonFor(String(row.id), availability.runs),
    }));
    return { rows: rows.map((run) => ({ runs: [run] })), total: Number(data.meta?.count ?? rows.length) };
  }

  async standaloneShipments(page: number): Promise<DeletionPage<DeletionShipment>> {
    const { data } = await this.api.resource('shipments').list({
      page,
      pageSize: deletionPageSize,
      sort: ['-shipment_number', '-id'],
      filter: { 'runs.id': { $notExists: true } },
      fields: shipmentFields,
      appends: ['chinese_client'],
    });
    return this.shipmentPage(data);
  }

  async linkedShipments(run: DeletionRun, page: number): Promise<DeletionPage<DeletionShipment>> {
    const { data } = await this.api.resource('transport_runs.shipments', run.id).list({
      page,
      pageSize: deletionPageSize,
      sort: ['shipment_number', 'id'],
      fields: shipmentFields,
      appends: ['chinese_client'],
    });
    return this.shipmentPage(data, run);
  }

  private async shipmentPage(
    result: {
      data: WireRow[];
      meta?: { count?: number };
    },
    run?: DeletionRun,
  ): Promise<DeletionPage<DeletionShipment>> {
    const { data, meta } = result;
    if (!data.length) return { rows: [], total: Number(meta?.count ?? 0) };
    const availability = await loadDeletionAvailability(this.api, {
      runIds: [],
      shipmentIds: data.map((row) => String(row.id)),
    });
    const rows = data.map((row) => shipment(row, reasonFor(String(row.id), availability.shipments), run));
    return { rows, total: Number(meta?.count ?? rows.length) };
  }

  preview(selection: WorkspaceDeletionInput) {
    return previewWorkspaceDeletion(this.api, selection);
  }

  remove(selection: WorkspaceDeletionInput, expectedRevision: string) {
    return deleteWorkspaceSelection(this.api, selection, expectedRevision);
  }
}
