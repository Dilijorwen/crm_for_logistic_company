/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { VedAccessJournal, VedAccessRow, VedRuleTarget } from '../../../../contracts/processDocuments';
import type { JournalPlace } from './permissionJournal';

export const vehicles = 'Транспортные средства (ТС)';
export const declarations = 'Таможенные декларации (ДТ)';
export const previousRules = 'Прежние правила';

export function vedKey(target: VedRuleTarget) {
  return 'ved:' + target;
}

export function vedPaths(place: JournalPlace) {
  return place.paths ?? [place.path];
}

export function addVedScopes(
  places: Map<string, JournalPlace>,
  companies: Map<string, string>,
  snapshot?: VedAccessJournal,
) {
  const processes = new Map<string, string>();
  const rules = new Map(snapshot?.rules.map((item) => [item.target, item.rules]));
  const rowsByTarget = new Map<VedRuleTarget, VedAccessRow[]>();

  function add(target: VedRuleTarget, path: string[], processId?: string, row?: VedAccessRow) {
    const id = vedKey(target);
    if (row) {
      const links = rowsByTarget.get(target) ?? [];
      links.push(row);
      rowsByTarget.set(target, links);
    }
    const existing = places.get(id);
    if (existing) {
      if (row?.companyId && !existing.companyIds.includes(row.companyId)) existing.companyIds.push(row.companyId);
      // The same declaration is shown under each linked vehicle. Both edit one rule.
      if (target.startsWith('shipment:') && !vedPaths(existing).some((parts) => parts.join('/') === path.join('/'))) {
        (existing.paths ??= [existing.path]).push(path);
      }
      return;
    }
    places.set(id, {
      id,
      kind: 'ved',
      area: 'ved',
      target,
      processId,
      path,
      rules: rules.get(target) ?? [],
      companyIds: row?.companyId ? [row.companyId] : [],
    });
  }

  add('runs', [vehicles]);
  add('shipments', [vehicles, declarations]);
  for (const row of snapshot?.rows ?? []) {
    const processId = row.processNumber == null ? undefined : String(row.processNumber);
    if (processId) {
      processes.set(processId, 'Процесс №' + processId);
      add(`process:${processId}`, ['Весь процесс'], processId, row);
    }
    const group = processId ? [] : ['Без процесса'];
    if (row.runId && row.runTitle) add(`run:${row.runId}`, [...group, row.runTitle], processId, row);
    if (row.shipmentId && row.shipmentTitle) {
      add(`shipment:${row.shipmentId}`, [...group, row.runTitle ?? 'Без ТС', row.shipmentTitle], processId, row);
    }
  }
  for (const legacy of snapshot?.legacyAllFiles ?? []) {
    const target: VedRuleTarget = `legacy:${legacy.companyId ?? 'all'}`;
    const company = legacy.companyId
      ? companies.get(legacy.companyId) ?? 'Компания №' + legacy.companyId
      : 'Общее правило';
    const id = vedKey(target);
    places.set(id, {
      id,
      kind: 'ved',
      area: 'ved',
      target,
      companyIds: legacy.companyId ? [legacy.companyId] : [],
      path: [previousRules, 'Прежние права на все файлы', company],
      rules: legacy.rules,
    });
  }
  for (const [target, saved] of rules) {
    const id = vedKey(target);
    if (places.has(id) || !saved.length) continue;
    const [kind, number] = target.split(':');
    const label = kind === 'process' ? 'Процесс' : kind === 'run' ? 'ТС' : 'ДТ';
    places.set(id, {
      id,
      area: 'ved',
      kind: 'ved',
      target,
      retired: true,
      path: [previousRules, 'Вне каталога', label + ' №' + number],
      rules: saved,
      companyIds: [],
    });
  }
  return { processes, rowsByTarget };
}

export function folderOwnerTarget(place: JournalPlace) {
  if (place.kind !== 'folder') return;
  if (place.pattern.owner === 'run') return `run:${place.folder.ownerId}` as const;
  if (place.pattern.owner === 'shipment') return `shipment:${place.folder.ownerId}` as const;
}

export function attachVedFolder(places: Map<string, JournalPlace>, place: JournalPlace) {
  const target = folderOwnerTarget(place);
  if (!target || place.kind !== 'folder') return;
  const owner = places.get(vedKey(target));
  if (!owner) return;
  place.processId = owner.processId;
  const relative = [...place.pattern.path.slice(0, -1), place.folder.title];
  place.paths = vedPaths(owner).map((path) => [...path, ...relative]);
  place.path = place.paths[0];
}
