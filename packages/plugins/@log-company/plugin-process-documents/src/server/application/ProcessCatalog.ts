/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CatalogFolder, CatalogNode } from '../../contracts/documentCatalog';
import { processPeriod, runCatalogTitle } from '../../contracts/catalogFolders';

export interface ProcessCatalogRow {
  processNumber: number | null;
  createdAt: Date | string | null;
  runId: string | null;
  runNumber: number | null;
  registration: string | null;
  shipmentId: string | null;
  shipmentNumber: number | null;
  cardNumber: number | null;
  companyId: string | null;
}

type Owner = 'run' | 'shipment';

export function processPath(row: ProcessCatalogRow, owner: Owner): CatalogNode[] {
  const number = row.processNumber;
  const groups = number
    ? [...processPeriod(row.createdAt), { id: 'process-' + number, title: 'Процесс №' + number }]
    : [owner === 'run' ? { id: 'vehicles', title: 'ТС без процесса' } : { id: 'cards', title: 'Карточки ДТ без ТС' }];
  const path: CatalogNode[] = [{ type: 'ved' }, ...groups.map((folder) => ({ type: 'processGroup' as const, folder }))];
  if (owner === 'run' && row.runId) {
    const title = runCatalogTitle({ run_number: row.runNumber, vehicle: { registration_number: row.registration } });
    path.push({ type: 'run', run: { id: row.runId, title } });
  } else if (owner === 'shipment' && row.shipmentId) {
    const title = row.cardNumber ? 'ДТ №' + row.cardNumber : 'ДТ в реестре №' + row.shipmentNumber;
    path.push({ type: 'shipment', shipment: { id: row.shipmentId, title } });
  }
  return path;
}

// One vehicle may carry several cards, and several vehicles may share one card.
export function processCatalogFolders(rows: ProcessCatalogRow[], runs: Set<string>, cards: Set<string>) {
  const roots: CatalogFolder[] = [];
  const groups = new Map<string, CatalogFolder>();
  function append(row: ProcessCatalogRow, owner: Owner) {
    let parent: CatalogFolder | undefined;
    for (const node of processPath(row, owner)) {
      if (node.type === 'processGroup') {
        let group = groups.get(node.folder.id);
        if (!group) {
          group = node.folder;
          groups.set(group.id, group);
          const children = parent ? (parent.children ??= []) : roots;
          children.push(group);
        }
        parent = group;
      }
      if (parent && node.type === 'run') (parent.items ??= []).push(node.run);
      if (parent && node.type === 'shipment') (parent.cards ??= []).push(node.shipment);
    }
  }
  const seenRuns = new Set<string>();
  const seenCards = new Set<string>();
  for (const row of rows) {
    if (row.runId && runs.has(row.runId) && !seenRuns.has(row.runId)) {
      append(row, 'run');
      seenRuns.add(row.runId);
    }
    if (row.shipmentId && cards.has(row.shipmentId) && !seenCards.has(row.shipmentId)) {
      append(row, 'shipment');
      seenCards.add(row.shipmentId);
    }
  }
  return roots;
}
