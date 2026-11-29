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
import type { WorkspaceDeletionBlockReason, WorkspaceDeletionInput } from '../../../../shared/workspaceDeletion';
import {
  deleteWorkspaceSelection,
  loadDeletionAvailability,
  previewWorkspaceDeletion,
} from '../../../entities/workspace-deletion';

type WireRow = Record<string, unknown> & { id: string | number };
export interface DeletionShipment {
  id: string;
  number: string;
  client: string;
  invoice: string;
  declaration: string;
  application: string;
  blockReason: WorkspaceDeletionBlockReason | null;
}
export interface DeletionRun {
  id: string;
  number: string;
  transport: string;
  registration: string;
  managers: string;
  declarants: string;
  blockReason: WorkspaceDeletionBlockReason | null;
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

function shipment(row: WireRow, blockReason: DeletionShipment['blockReason']): DeletionShipment {
  return {
    id: String(row.id),
    number: text(row.shipment_number),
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

  async runs(page: number): Promise<DeletionPage<DeletionRun>> {
    const { data } = await this.api.resource('transport_runs').list({
      page,
      pageSize: deletionPageSize,
      sort: ['-run_number', '-id'],
      appends: ['managers', 'declarants'],
      fields: ['id', 'run_number', 'transport_type', 'registration_number_input', 'managers', 'declarants'],
    });
    const result: WireRow[] = data.data;
    if (!result.length) return { rows: [], total: Number(data.meta?.count ?? 0) };
    const availability = await loadDeletionAvailability(this.api, {
      runIds: result.map((row) => String(row.id)),
      shipmentIds: [],
    });
    const rows = result.map((row) => ({
      id: String(row.id),
      number: text(row.run_number),
      transport: TRANSPORT_TYPE_LABELS[row.transport_type as TransportType] ?? text(row.transport_type),
      registration: text(row.registration_number_input),
      managers: names(row.managers, (person) => person.nickname || person.username),
      declarants: names(row.declarants, (person) => person.nickname || person.username),
      blockReason: reasonFor(String(row.id), availability.runs),
    }));
    return { rows, total: Number(data.meta?.count ?? rows.length) };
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

  async linkedShipments(runId: string, page: number): Promise<DeletionPage<DeletionShipment>> {
    const { data } = await this.api.resource('transport_runs.shipments', runId).list({
      page,
      pageSize: deletionPageSize,
      sort: ['shipment_number', 'id'],
      fields: shipmentFields,
      appends: ['chinese_client'],
    });
    return this.shipmentPage(data);
  }

  private async shipmentPage(result: {
    data: WireRow[];
    meta?: { count?: number };
  }): Promise<DeletionPage<DeletionShipment>> {
    const { data, meta } = result;
    if (!data.length) return { rows: [], total: Number(meta?.count ?? 0) };
    const availability = await loadDeletionAvailability(this.api, {
      runIds: [],
      shipmentIds: data.map((row) => String(row.id)),
    });
    const rows = data.map((row) => shipment(row, reasonFor(String(row.id), availability.shipments)));
    return { rows, total: Number(meta?.count ?? rows.length) };
  }

  preview(selection: WorkspaceDeletionInput) {
    return previewWorkspaceDeletion(this.api, selection);
  }

  remove(selection: WorkspaceDeletionInput, expectedRevision: string) {
    return deleteWorkspaceSelection(this.api, selection, expectedRevision);
  }
}
