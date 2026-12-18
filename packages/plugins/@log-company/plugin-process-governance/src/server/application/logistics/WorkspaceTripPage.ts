/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { transportGroups, type TransportLink, type VehicleConnection } from '../../domain/logistics/TransportTrips';
import type { WorkspacePageQuery } from './ports/WorkspaceReadModel';

export interface WorkspaceLink extends TransportLink {
  createdAt: number | null;
}

function newestFirst(left: WorkspaceLink, right: WorkspaceLink) {
  if (left.createdAt !== right.createdAt) {
    if (left.createdAt === null) return 1;
    if (right.createdAt === null) return -1;
    return right.createdAt - left.createdAt;
  }
  // The database IDs can be larger than Number.MAX_SAFE_INTEGER.
  return right.runId.length - left.runId.length || right.runId.localeCompare(left.runId);
}

export function workspaceTripPage(
  accessible: WorkspaceLink[],
  matching: TransportLink[],
  query: Pick<WorkspacePageQuery, 'page' | 'pageSize' | 'tripFilter' | 'tripOrder' | 'processRunId'>,
  connections: VehicleConnection[] = [],
) {
  const vehicles = new Map(accessible.map((link) => [link.runId, link]));
  const order = [...vehicles.values()].sort(newestFirst);
  const position = new Map(order.map((item, index) => [item.runId, index]));
  const rank = (id: string) => position.get(id) ?? order.length;
  const latest = order[0]?.runId;
  const matches = new Map<string, Set<string>>();
  for (const { runId, shipmentId } of matching) {
    const items = matches.get(runId) ?? new Set<string>();
    if (shipmentId) items.add(shipmentId);
    matches.set(runId, items);
  }
  const visibleShipments = new Set<string>();
  let vehicleCount = 0;
  let tripCount = 0;
  const groups = transportGroups(accessible, connections).flatMap(({ runIds, shipmentIds }) => {
    if (query.processRunId && !runIds.includes(query.processRunId)) return [];
    const hasTrip = runIds.length > 1 || shipmentIds.size > 0;
    if (query.tripFilter === 'latestTrip' && (!hasTrip || !runIds.includes(latest))) return [];
    if (query.tripFilter === 'multi' && runIds.length < 2) return [];
    if (query.tripFilter === 'single' && (!hasTrip || runIds.length !== 1)) return [];
    runIds.sort((a, b) => rank(a) - rank(b));
    const newest = rank(runIds[0]);
    if (query.tripOrder === 'oldest') runIds.reverse();
    const visible = runIds.filter((id) => matches.has(id) && (query.tripFilter !== 'latest' || id === latest));
    if (!visible.length) return [];
    for (const runId of visible) for (const id of matches.get(runId) ?? []) visibleShipments.add(id);
    vehicleCount += visible.length;
    if (hasTrip) tripCount++;
    return [{ runIds, visible, shipmentCount: shipmentIds.size, newest }];
  });
  groups.sort((a, b) => (query.tripOrder === 'oldest' ? b.newest - a.newest : a.newest - b.newest));
  const count = groups.length;
  const totalPage = Math.ceil(count / query.pageSize);
  const page = Math.min(query.page, Math.max(1, totalPage));
  const offset = (page - 1) * query.pageSize;
  const pageGroups = groups.slice(offset, offset + query.pageSize);
  return { count, page, totalPage, vehicleCount, tripCount, shipmentCount: visibleShipments.size, groups: pageGroups };
}
