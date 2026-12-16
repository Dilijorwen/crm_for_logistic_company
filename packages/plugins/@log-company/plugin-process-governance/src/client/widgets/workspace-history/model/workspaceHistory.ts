/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { fetchWorkspaceProcess, workspaceRecordIds } from '../../../shared/lib';
import type { APIClient } from '@nocobase/client';

interface HistoryRow {
  id: string | number;
  event_type?: string;
  field_label?: string;
  old_value?: string;
  new_value?: string;
  createdAt: string;
  createdBy?: { nickname?: string; username?: string };
}

export interface WorkspaceHistoryEntry extends HistoryRow {
  key: string;
  source: string;
}

const historyQuery = {
  paginate: false,
  sort: ['-createdAt', '-id'],
  fields: ['id', 'event_type', 'field_label', 'old_value', 'new_value', 'createdAt'],
  appends: ['createdBy'],
};

export async function loadWorkspaceHistory(
  api: Pick<APIClient, 'resource'>,
  runId: string,
): Promise<WorkspaceHistoryEntry[]> {
  const { trip, rows } = await fetchWorkspaceProcess(api, runId);
  const shipments = new Map<string, string>();
  for (const row of rows) {
    const id = workspaceRecordIds(row.id)?.shipmentId;
    if (id)
      shipments.set(
        id,
        recordLabel('Карточка ДТ', row.shipment_number == null ? undefined : String(row.shipment_number)),
      );
  }
  async function history(type: 'run' | 'shipment', id: string, source: string) {
    const response = await api
      .resource(type === 'run' ? 'transport_runs.history' : 'shipments.history', id)
      .list(historyQuery);
    const events: HistoryRow[] = response.data.data;
    return events.map((event) => ({ ...event, key: type + ':' + event.id, source }));
  }
  const entries = (
    await Promise.all([
      ...(trip.vehicles ?? []).map((vehicle) => history('run', vehicle.id, recordLabel('ТС', vehicle.run_number))),
      ...[...shipments].map(([id, label]) => history('shipment', id, label)),
    ])
  ).flat();
  return entries.sort(
    (first, second) =>
      Date.parse(second.createdAt) - Date.parse(first.createdAt) || second.key.localeCompare(first.key),
  );
}

function recordLabel(type: string, number: string | number | undefined): string {
  return number == null ? type : `${type} №${number}`;
}
