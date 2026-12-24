/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { workspaceRecordIds, type WorkspaceTrip } from '@log-company/plugin-process-governance/client';
import { readShipmentLinks, relationIds } from './directoryLinks';

export interface CargoTransportInfo {
  processNumber?: number;
  processCardNumber?: number;
  chineseClientName?: string;
  importerName?: string;
  status?: string;
  invoiceNumber?: string;
  declarationNumber?: string;
  applicationNumber?: string;
  invoiceValue?: string;
  customsPayments?: string;
  vehicles: { id: string; registration_number?: string; transport_type?: string }[];
}

function text(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() || undefined : undefined;
}

function cardDetails(row: Record<string, unknown>) {
  return {
    status: text(row.status),
    invoiceNumber: 'invoice_number' in row ? text(row.invoice_number) ?? '' : undefined,
    declarationNumber: text(row.declaration_number),
    applicationNumber: text(row.application_number),
    invoiceValue: text(row.invoice_value),
    customsPayments: text(row.customs_payments_amount),
  };
}

export async function loadCargoTransport(
  api: APIClient,
  shipmentIds: string[],
): Promise<Map<string, CargoTransportInfo>> {
  const { rows, trips, detached } = await readShipmentLinks(api, relationIds(shipmentIds), true);
  const result = new Map<string, CargoTransportInfo>();
  const byRun = new Map<string, WorkspaceTrip>();
  for (const trip of trips) for (const runId of trip.runIds) byRun.set(runId, trip);
  // Only the returned pairs belong to this card. Other vehicles can share the same process.
  for (const row of rows) {
    const pair = workspaceRecordIds(row.id);
    if (!pair?.shipmentId) continue;
    const { runId, shipmentId } = pair;
    const trip = byRun.get(runId);
    const card: CargoTransportInfo = result.get(shipmentId) ?? {
      ...cardDetails(row),
      processNumber: trip?.number,
      processCardNumber: trip?.cardNumbers?.[shipmentId] ?? row.process_card_number,
      chineseClientName: text(row.chinese_client_name),
      importerName: text(row.company_name),
      vehicles: [],
    };
    if (!card.vehicles.some(({ id }) => id === runId)) {
      card.vehicles.push({
        id: runId,
        registration_number: text(row.registration_number),
        transport_type: text(row.transport_type),
      });
    }
    result.set(shipmentId, card);
  }
  for (const card of detached) {
    result.set(String(card.id), {
      ...cardDetails(card),
      chineseClientName:
        card.chinese_client
          ?.map((client) => text(client.name))
          .filter(Boolean)
          .join(', ') || undefined,
      importerName: text(card.company?.name),
      vehicles: [],
    });
  }
  return result;
}
