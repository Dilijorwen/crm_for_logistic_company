/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CatalogFolder, CatalogNode, CatalogRun } from '../../contracts/documentCatalog';
import { processPeriod, runCatalogTitle } from '../../contracts/catalogFolders';

export interface ProcessCatalogRow {
  processNumber: number | null;
  createdAt: Date | string | null;
  runId: string | null;
  runCreatedAt?: Date | string | null;
  runUpdatedAt?: Date | string | null;
  runUpdatedByName?: string | null;
  runNumber: number | null;
  registration: string | null;
  shipmentId: string | null;
  shipmentCreatedAt?: Date | string | null;
  shipmentUpdatedAt?: Date | string | null;
  shipmentUpdatedByName?: string | null;
  shipmentNumber: number | null;
  cardNumber: number | null;
  companyId: string | null;
}

type Owner = 'run' | 'shipment';

function timestamp(value: Date | string | null | undefined) {
  return value instanceof Date ? value.toISOString() : value ?? undefined;
}

function ownerMetadata(row: ProcessCatalogRow, owner: Owner) {
  return {
    createdAt: timestamp(row[`${owner}CreatedAt`]),
    updatedAt: timestamp(row[`${owner}UpdatedAt`]),
    updatedByName: row[`${owner}UpdatedByName`] ?? undefined,
  };
}

export function processPath(row: ProcessCatalogRow, owner: Owner): CatalogNode[] {
  const number = row.processNumber;
  const groups = number
    ? [...processPeriod(row.createdAt), { id: 'process-' + number, title: 'Процесс №' + number }]
    : [row.runId ? { id: 'vehicles', title: 'ТС без процесса' } : { id: 'cards', title: 'Карточки ДТ без ТС' }];
  const path: CatalogNode[] = [{ type: 'ved' }, ...groups.map((folder) => ({ type: 'processGroup' as const, folder }))];
  if (owner === 'shipment' && !row.runId && number) {
    path.push({ type: 'processGroup', folder: { id: 'cards-' + number, title: 'Карточки ДТ без ТС' } });
  }
  if (row.runId) {
    const title = runCatalogTitle({ run_number: row.runNumber, vehicle: { registration_number: row.registration } });
    path.push({ type: 'run', run: { id: row.runId, title } });
  }
  if (owner === 'shipment' && row.shipmentId) {
    const title = row.cardNumber ? 'ДТ №' + row.cardNumber : 'ДТ в реестре №' + row.shipmentNumber;
    path.push({ type: 'shipment', shipment: { id: row.shipmentId, title } });
  }
  return path;
}

// One vehicle may carry several cards, and several vehicles may share one card.
export function processCatalogFolders(rows: ProcessCatalogRow[], runs: Set<string>, cards: Set<string>) {
  const roots: CatalogFolder[] = [];
  const groups = new Map<string, CatalogFolder>();
  const vehicles = new Map<string, CatalogRun>();
  function append(row: ProcessCatalogRow, owner: Owner) {
    let parent: CatalogFolder | undefined;
    let vehicle: CatalogRun | undefined;
    for (const node of processPath(row, owner)) {
      if (node.type === 'processGroup') {
        let group = groups.get(node.folder.id);
        if (!group) {
          group =
            node.folder.id === 'process-' + row.processNumber
              ? { ...node.folder, createdAt: timestamp(row.createdAt) }
              : node.folder;
          groups.set(group.id, group);
          const children = parent ? (parent.children ??= []) : roots;
          children.push(group);
        }
        parent = group;
      }
      if (parent && node.type === 'run') {
        const key = String(node.run.id);
        vehicle = vehicles.get(key);
        if (!vehicle) {
          vehicle = { ...node.run, ...ownerMetadata(row, 'run') };
          vehicles.set(key, vehicle);
          (parent.items ??= []).push(vehicle);
        }
      }
      if (parent && node.type === 'shipment')
        ((vehicle ?? parent).cards ??= []).push({ ...node.shipment, ...ownerMetadata(row, 'shipment') });
    }
  }
  const links = new Set<string>();
  for (const row of rows) {
    if (row.runId && !runs.has(row.runId)) continue;
    if (row.shipmentId && cards.has(row.shipmentId)) {
      const key = [row.runId, row.shipmentId].join(':');
      if (links.has(key)) continue;
      links.add(key);
      append(row, 'shipment');
    } else if (row.runId && !vehicles.has(row.runId)) {
      append(row, 'run');
    }
  }
  return roots;
}
