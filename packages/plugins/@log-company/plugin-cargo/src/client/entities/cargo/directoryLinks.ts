/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import {
  workspaceRecordIds,
  type WorkspaceRow,
  type WorkspaceTrip,
} from '@log-company/plugin-process-governance/client';
import { isCargoIdentifier } from '../../../contracts/cargo';
import type { Order, Reference, Shipment } from './api';

export type DirectoryOrder = Pick<Order, 'id' | 'shipment_id' | 'status'>;
export type DetachedShipment = Pick<Shipment, 'id' | 'invoice_number'> & { status?: string; createdAt?: string };
type ShipmentDetails = DetachedShipment &
  Pick<Shipment, 'chinese_client' | 'declaration_number'> & {
    company?: Reference;
    application_number?: string;
    invoice_value?: string | number;
    customs_payments_amount?: string | number;
  };

export function relationIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.map((item: unknown) => (item && typeof item === 'object' && 'id' in item ? item.id : item));
  return [...new Set(ids.filter(isCargoIdentifier).map(String))];
}

// Read separately so associations are never registered with the client edit form.
export async function readClientRelations(api: APIClient, id: string, orders: boolean) {
  const collection = orders ? 'russian_clients' : 'chinese_clients';
  const field = orders ? 'cargo_orders' : 'shipments';
  const result = await api.resource(collection).get({ filterByTk: id, appends: [field] });
  const record = result.data.data;
  if (String(record?.id) !== id || !Array.isArray(record[field])) return undefined;
  return relationIds(record[field]);
}

const batchSize = 50;

function forbidden(error: unknown) {
  return (error as { response?: { status?: number } })?.response?.status === 403;
}

async function listByIds<T extends { id: string | number }>(
  api: APIClient,
  ids: string[],
  resource: string,
  fields: string[],
  filter: Record<string, unknown> = {},
  appends?: string[],
) {
  const records = new Map<string, T>();
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = ids.slice(offset, offset + batchSize);
    const response = await api.resource(resource).list({
      filter: { id: { $in: batch }, ...filter },
      fields,
      ...(appends && { appends }),
      pageSize: batchSize,
    });
    const data: T[] = response.data.data;
    for (const record of data) {
      if (batch.includes(String(record.id))) records.set(String(record.id), record);
    }
  }
  return [...records.values()];
}

async function readProcesses(api: APIClient, ids: string[], extraFields: string[]) {
  const runs = new Map<string, WorkspaceRow[]>();
  const trips = new Map<string, WorkspaceTrip>();
  const linked = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = ids.slice(offset, offset + batchSize);
    // Workspace IDs are runId:shipmentId. Include the separator to distinguish e.g. 7 and 17.
    const response = await api.resource('logistics_work_items').list({
      workspaceGroupByRun: true,
      filter: { id: { $endWith: batch.map((id) => ':' + id) } },
      fields: [
        'id',
        'registration_number',
        'run_number',
        'transport_type',
        'shipment_number',
        'invoice_number',
        'status',
        ...extraFields,
      ],
      pageSize: batchSize,
    });
    const { data, meta } = response.data as { data: WorkspaceRow[]; meta: { workspace: { trips: WorkspaceTrip[] } } };
    // Trip metadata includes other clients. Only the filtered rows belong in this card.
    const byRun = new Map(meta.workspace.trips.flatMap((trip) => trip.runIds.map((id) => [id, trip] as const)));
    for (const row of data) {
      const pair = workspaceRecordIds(row.id);
      if (!pair?.shipmentId || !batch.includes(pair.shipmentId)) continue;
      const trip = byRun.get(pair.runId);
      if (!trip) continue;
      trips.set(trip.runIds[0], trip);
      const rows = runs.get(pair.runId) ?? [];
      rows.push(row);
      runs.set(pair.runId, rows);
      linked.add(pair.shipmentId);
    }
  }
  const processes = [...trips.values()];
  const rows = processes.flatMap((trip) => trip.runIds.flatMap((id) => runs.get(id) ?? []));
  return { rows, trips: processes, linked };
}

export async function readShipmentLinks(api: APIClient, shipmentIds: string[], includeDetails = false) {
  const details = includeDetails
    ? ['declaration_number', 'application_number', 'invoice_value', 'customs_payments_amount']
    : [];
  const fields = includeDetails ? [...details, 'chinese_client_name', 'company_name'] : [];
  const { rows, trips, linked } = await readProcesses(api, shipmentIds, fields).catch((error: unknown) => {
    if (!forbidden(error)) throw error;
    return { rows: [], trips: [], linked: new Set<string>() };
  });
  const missing = shipmentIds.filter((id) => !linked.has(id));
  // Absence from the workspace alone can be caused by access restrictions.
  const detached = await listByIds<ShipmentDetails>(
    api,
    missing,
    'shipments',
    ['id', 'invoice_number', 'createdAt', 'status', ...details],
    { 'runs.id': { $notExists: true } },
    includeDetails ? ['chinese_client', 'company'] : undefined,
  ).catch((error: unknown) => {
    if (!forbidden(error)) throw error;
    return [];
  });
  return { rows, trips, linked, detached, restricted: missing.length > detached.length };
}

export async function loadDirectoryLinks(api: APIClient, ids: string[], orders: boolean) {
  const records = orders
    ? await listByIds<DirectoryOrder>(api, ids, 'cargo_orders', ['id', 'shipment_id', 'status'])
    : [];
  const shipmentIds = orders ? relationIds(records.map((order) => order.shipment_id)) : ids;
  const { rows, trips, linked, detached, restricted } = await readShipmentLinks(api, shipmentIds);
  const byShipment = new Map<string, DirectoryOrder[]>();
  const unassigned: DirectoryOrder[] = [];
  const unavailable: DirectoryOrder[] = [];
  const visible = new Set([...linked, ...detached.map((card) => String(card.id))]);
  for (const order of records) {
    const id = String(order.shipment_id);
    if (order.shipment_id === null) unassigned.push(order);
    else if (!visible.has(id)) unavailable.push(order);
    else byShipment.set(id, [...(byShipment.get(id) ?? []), order]);
  }
  return {
    rows,
    trips,
    byShipment,
    detached,
    unassigned,
    unavailable,
    restricted: orders ? records.length < ids.length : restricted,
  };
}
