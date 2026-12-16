/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { WorkspaceRow, WorkspaceTableMeta, WorkspaceTrip } from '../../../../shared/workspace';
import { workspaceRecordIds } from '../../../shared/lib';

export interface WorkspaceRunGroup {
  id: string;
  row: WorkspaceRow;
  shipments: WorkspaceRow[];
  total: number;
  trip?: WorkspaceTrip;
}

export function workspaceGroups(rows: WorkspaceRow[], meta?: WorkspaceTableMeta): WorkspaceRunGroup[] {
  const groups = new Map<string, WorkspaceRunGroup>();
  const trips = new Map(meta?.trips?.flatMap((trip) => trip.runIds.map((id) => [id, trip] as const)));
  for (const row of rows) {
    const ids = workspaceRecordIds(row.id);
    if (!ids) continue;
    let group = groups.get(ids.runId);
    if (!group) {
      group = { id: ids.runId, row, shipments: [], total: 0, trip: trips.get(ids.runId) };
      groups.set(ids.runId, group);
    }
    if (ids.shipmentId) group.shipments.push(row);
  }
  for (const group of groups.values()) group.total = meta?.runTotals[group.id] ?? group.shipments.length;
  return [...groups.values()];
}

export function processKey(trip: WorkspaceTrip) {
  // Access scopes can split one process number into several independent groups.
  return 'process:' + (trip.number ?? '') + ':' + [...trip.runIds].sort().join(',');
}

export function groupedTableRows(groups: WorkspaceRunGroup[], collapsed: ReadonlySet<string>) {
  const rows: WorkspaceRow[] = [];
  const cells = new Map<string, { group: WorkspaceRunGroup; tripSpan: number; vehicleSpan: number }>();
  let first: { group: WorkspaceRunGroup; tripSpan: number } | undefined;
  for (const group of groups) {
    const key = group.trip && processKey(group.trip);
    if (key && collapsed.has(key)) {
      if (!cells.has(key)) {
        rows.push({ id: key, workspaceHeader: true });
        cells.set(key, { group, tripSpan: 1, vehicleSpan: 0 });
      }
      first = undefined;
      continue;
    }
    const items = group.shipments.length ? group.shipments : [group.row];
    for (const [index, row] of items.entries()) {
      const cell = { group, tripSpan: 0, vehicleSpan: index === 0 ? items.length : 0 };
      if (!first || (group.trip ? first.group.trip !== group.trip : first.group !== group)) first = cell;
      first.tripSpan++;
      cells.set(row.id, cell);
      rows.push(row);
    }
  }
  return { rows, cells };
}

/** Selecting/deselecting one occurrence changes every visible occurrence of that shipment. */
export function synchronizedShipmentSelection(
  previous: WorkspaceRow[],
  requested: WorkspaceRow[],
  available: WorkspaceRow[],
): WorkspaceRow[] {
  const requestedKeys = new Set(requested.map((row) => row.id));
  const deselected = new Set(
    previous
      .filter((row) => !requestedKeys.has(row.id))
      .map((row) => workspaceRecordIds(row.id)?.shipmentId)
      .filter(Boolean),
  );
  const selected = new Set(
    requested.map((row) => workspaceRecordIds(row.id)?.shipmentId).filter((id) => id && !deselected.has(id)),
  );
  const rows = [...requested, ...available].filter((row) => selected.has(workspaceRecordIds(row.id)?.shipmentId));
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}
