/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LogisticsError } from './LogisticsError';

export interface TransportLink {
  runId: string;
  shipmentId: string | null;
}

export interface TransportGroup {
  runIds: string[];
  shipmentIds: Set<string>;
}

export interface VehicleConnection {
  runId: string;
  sourceId: string;
  reexport: boolean;
}

// Vehicle links join processes but never contribute a declaration to either vehicle.
export function transportGroups(links: TransportLink[], connections: VehicleConnection[] = []): TransportGroup[] {
  const shipments = new Map<string, Set<string>>();
  const owners = new Map<string, string[]>();
  for (const { runId, shipmentId } of links) {
    const shipmentsOfRun = shipments.get(runId) ?? new Set<string>();
    shipments.set(runId, shipmentsOfRun);
    if (!shipmentId || shipmentsOfRun.has(shipmentId)) continue;
    shipmentsOfRun.add(shipmentId);
    const runs = owners.get(shipmentId) ?? [];
    runs.push(runId);
    owners.set(shipmentId, runs);
  }
  const adjacent = new Map<string, Set<string>>();
  for (const { runId, sourceId } of connections) {
    // The caller supplies only accessible vehicles. Never bridge two groups through a hidden one.
    if (!shipments.has(runId) || !shipments.has(sourceId)) continue;
    for (const [left, right] of [
      [runId, sourceId],
      [sourceId, runId],
    ]) {
      const neighbors = adjacent.get(left) ?? new Set<string>();
      neighbors.add(right);
      adjacent.set(left, neighbors);
    }
  }
  const groups: TransportGroup[] = [];
  const visited = new Set<string>();
  for (const first of shipments.keys()) {
    if (visited.has(first)) continue;
    const runIds = [first];
    const shipmentIds = new Set<string>();
    visited.add(first);
    for (let index = 0; index < runIds.length; index++) {
      for (const other of adjacent.get(runIds[index]) ?? []) {
        if (visited.has(other)) continue;
        visited.add(other);
        runIds.push(other);
      }
      for (const shipmentId of shipments.get(runIds[index]) ?? []) {
        if (shipmentIds.has(shipmentId)) continue;
        shipmentIds.add(shipmentId);
        for (const other of owners.get(shipmentId) ?? []) {
          if (visited.has(other)) continue;
          visited.add(other);
          runIds.push(other);
        }
      }
    }
    groups.push({ runIds, shipmentIds });
  }
  return groups;
}

// A workspace deletion detaches declarations before deleting vehicles. A vehicle
// scheduled for deletion cannot win the split while its process has a survivor.
function survivingTripLinks(links: TransportLink[], previous: Map<string, number>, deleting: ReadonlySet<string>) {
  const survivingNumbers = new Set<number>();
  for (const [runId, number] of previous) {
    if (!deleting.has(runId)) survivingNumbers.add(number);
  }
  return links.filter(({ runId }) => {
    if (!deleting.has(runId)) return true;
    // Keep the existing deletion behaviour when the entire process disappears.
    const number = previous.get(runId);
    return number !== undefined && !survivingNumbers.has(number);
  });
}

/** Links arrive in vehicle creation order, which breaks ties when a trip splits. */
export function planTripNumbers(
  links: TransportLink[],
  previous: Map<string, number>,
  connections: VehicleConnection[] = [],
  deleting?: ReadonlySet<string>,
) {
  if (deleting?.size) links = survivingTripLinks(links, previous, deleting);
  const groups = transportGroups(links, connections).filter(
    (group) => group.runIds.length > 1 || group.shipmentIds.size,
  );
  const winners = new Map<number, { index: number; size: number }>();
  const removed = new Set(previous.keys());
  groups.forEach(({ runIds }, index) => {
    const sizes = new Map<number, number>();
    for (const id of runIds) {
      removed.delete(id);
      const number = previous.get(id);
      if (number) sizes.set(number, (sizes.get(number) ?? 0) + 1);
    }
    for (const [number, size] of sizes) {
      if (size > (winners.get(number)?.size ?? 0)) winners.set(number, { index, size });
    }
  });
  const retained = new Map<number, number>();
  for (const [number, { index }] of winners) {
    retained.set(index, Math.min(number, retained.get(index) ?? number));
  }
  const updates = groups
    .map(({ runIds }, index) => {
      const number = retained.get(index);
      return { number, runIds: runIds.filter((id) => !number || previous.get(id) !== number) };
    })
    .filter((group) => group.runIds.length);
  // A split keeps the conversation with the group that retained its number.
  const transfers: Array<{ from: number; to: number } | { from: number; runId: string }> = [];
  for (const [from, { index }] of winners) {
    const to = retained.get(index);
    if (to && to !== from) transfers.push({ from, to });
  }
  // An isolated vehicle loses its process number when the last card is detached.
  const assigned = new Set(winners.keys());
  for (const { runId } of links) {
    const from = previous.get(runId);
    if (from && !assigned.has(from) && removed.has(runId)) {
      transfers.push({ from, runId });
      assigned.add(from);
    }
  }
  return { updates, removed: [...removed], transfers };
}

export interface ChangedRelation {
  runId: string;
  shipmentId?: string;
  sourceId?: string;
}

// Check new links only. Old imports must not prevent unrelated operations.
export function assertSeparateReexportCards(
  links: TransportLink[],
  connections: VehicleConnection[],
  changed: ChangedRelation[],
) {
  const sources = new Map<string, string[]>();
  for (const edge of connections) {
    if (!edge.reexport) continue;
    const ids = sources.get(edge.runId) ?? [];
    ids.push(edge.sourceId);
    sources.set(edge.runId, ids);
  }
  if (!sources.size) return;
  const declarations = new Map<string, Set<string>>();
  for (const { runId, shipmentId } of links) {
    if (!shipmentId) continue;
    const ids = declarations.get(runId) ?? new Set<string>();
    ids.add(shipmentId);
    declarations.set(runId, ids);
  }
  const fail = () => {
    throw new LogisticsError(
      'REEXPORT_SHARED_DECLARATION',
      'Для реэкспорта создайте новую карточку ДТ. У исходного ТС и ТС реэкспорта не может быть общей карточки ДТ.',
    );
  };
  function relatives(start: string, graph: Map<string, string[]>) {
    const ids = new Set([start]);
    for (const id of ids) for (const next of graph.get(id) ?? []) ids.add(next);
    return ids;
  }
  const children = new Map<string, string[]>();
  for (const [child, parents] of sources)
    for (const parent of parents) {
      const ids = children.get(parent) ?? [];
      ids.push(child);
      children.set(parent, ids);
    }
  for (const { runId, sourceId, shipmentId } of changed) {
    if (shipmentId) {
      for (const graph of [sources, children])
        for (const id of relatives(runId, graph)) {
          if (id !== runId && declarations.get(id)?.has(shipmentId)) fail();
        }
    } else if (sourceId) {
      const inherited = new Set<string>();
      for (const id of relatives(sourceId, sources)) for (const card of declarations.get(id) ?? []) inherited.add(card);
      for (const id of relatives(runId, children))
        for (const card of declarations.get(id) ?? []) if (inherited.has(card)) fail();
    }
  }
}
