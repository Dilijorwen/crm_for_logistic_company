/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CatalogFolder, CatalogItem, CatalogId } from './documentCatalog';

export function catalogIdentifier(value: unknown): CatalogId | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value)) return value;
}

export function runCatalogTitle(row: Record<string, unknown>): string {
  const vehicle = (row.vehicle as { registration_number?: unknown } | null)?.registration_number;
  const suffix = typeof vehicle === 'string' && vehicle.trim() ? ` - ${vehicle.trim()}` : '';
  const number = String(row.run_number ?? '').trim();
  const title = number ? `ТС №${number}` : 'Транспортное средство';
  return title + suffix;
}

const catalogTimeZone = 'Asia/Vladivostok';
const calendar = new Intl.DateTimeFormat('ru-RU', {
  timeZone: catalogTimeZone,
  year: 'numeric',
  month: '2-digit',
});
const months = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: catalogTimeZone });
const permitSections: Record<string, string> = {
  active: 'В работе',
  archived: 'Архив',
  resumed: 'Возобновлённые',
};
const permitStatuses: Record<string, string> = {
  valid: 'Действителен',
  suspended: 'Приостановлен',
  terminated: 'Прекращен',
};
const permitTypes: Record<string, string> = {
  declaration_of_conformity: 'ДС',
  certificate_of_conformity: 'СС',
  state_registration_certificate: 'СГР',
};

export function runCatalogFolders(rows: Record<string, unknown>[]): CatalogFolder[] {
  const periods = new Map<string, CatalogItem[]>();
  for (const row of rows) {
    const id = catalogIdentifier(row.id);
    if (id === undefined) continue;
    const dates = (Array.isArray(row.shipments) ? row.shipments : []).flatMap((shipment: unknown) => {
      const createdAt = (shipment as { createdAt?: unknown } | null)?.createdAt;
      const time =
        createdAt instanceof Date ? createdAt.getTime() : typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
      return Number.isFinite(time) ? [time] : [];
    });
    const earliest = dates.reduce((value, date) => Math.min(value, date), Infinity);
    const parts = Number.isFinite(earliest) ? calendar.formatToParts(earliest) : [];
    const year = parts.find(({ type }) => type === 'year')?.value;
    const month = parts.find(({ type }) => type === 'month')?.value;
    const period = year && month ? `${year}-${month}` : '';
    const items = periods.get(period) || [];
    items.push({ id, title: runCatalogTitle(row) });
    periods.set(period, items);
  }

  const years = new Map<string, CatalogFolder & { children: CatalogFolder[] }>();
  for (const period of [...periods.keys()].sort().reverse()) {
    if (!period) continue;
    const year = period.slice(0, 4);
    const group = years.get(year) || { id: year, title: year, children: [] };
    const month = months.format(new Date(`${period}-01T00:00:00Z`));
    group.children.push({ id: period, title: month[0].toUpperCase() + month.slice(1), items: periods.get(period) });
    years.set(year, group);
  }
  const folders: CatalogFolder[] = Array.from(years.values());
  const undated = periods.get('');
  if (undated) folders.push({ id: 'undated', title: 'Без даты поставки', items: undated });
  return folders;
}

export function processPeriod(date: Date | string | null) {
  const time = date instanceof Date ? date.getTime() : date ? Date.parse(date) : NaN;
  if (!Number.isFinite(time)) return [{ id: 'undated', title: 'Без даты' }];
  const parts = calendar.formatToParts(time);
  const year = parts.find(({ type }) => type === 'year')?.value;
  const month = parts.find(({ type }) => type === 'month')?.value;
  if (!year || !month) return [{ id: 'undated', title: 'Без даты' }];
  const title = months.format(time);
  return [
    { id: year, title: year },
    { id: year + '-' + month, title: title[0].toUpperCase() + title.slice(1) },
  ];
}

type CatalogPermit = { id: CatalogId; type: string; number: string };

export function permitWorkspaceSection(workspace: unknown, status: unknown) {
  if (workspace === 'active' || workspace === 'archived' || workspace === 'resumed') return workspace;
  return status === 'suspended' || status === 'terminated' ? 'archived' : 'active';
}

export function permitCatalogFolders(
  rows: Record<string, unknown>[],
  includeWorkspaceSections = false,
): CatalogFolder[] {
  if (!includeWorkspaceSections) return permitStatusFolders(rows);

  const bySection = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const sectionKey = permitWorkspaceSection(row.workspace_section, row.status);
    const documents = bySection.get(sectionKey) ?? [];
    documents.push(row);
    bySection.set(sectionKey, documents);
  }
  return Object.entries(permitSections).map(([id, title]) => ({
    id,
    title,
    children: permitStatusFolders(bySection.get(id) ?? []),
  }));
}

function permitStatusFolders(rows: Record<string, unknown>[]): CatalogFolder[] {
  const byStatus = new Map<string, Map<string, CatalogPermit[]>>();
  for (const row of rows) {
    const id = catalogIdentifier(row.id);
    if (id === undefined) continue;
    const status = String(row.status);
    const statusKey = Object.prototype.hasOwnProperty.call(permitStatuses, status) ? status : 'unspecified';
    const internalNumber = String(catalogIdentifier(row.internal_number) ?? id);
    const typeKey = String(row.document_type);
    const type = Object.prototype.hasOwnProperty.call(permitTypes, typeKey) ? typeKey : 'unspecified';
    const number = typeof row.title === 'string' ? row.title.trim() : '';
    const byNumber = byStatus.get(statusKey) ?? new Map<string, CatalogPermit[]>();
    const documents = byNumber.get(internalNumber) ?? [];
    documents.push({ id, type, number });
    byNumber.set(internalNumber, documents);
    byStatus.set(statusKey, byNumber);
  }
  return [...Object.keys(permitStatuses), 'unspecified'].flatMap((status) => {
    const byNumber = byStatus.get(status);
    if (!byNumber) return [];
    const children = [...byNumber].map(([id, documents]) => permitNumberFolder(id, documents));
    return [{ id: status, title: permitStatuses[status] || 'Без статуса', children }];
  });
}

function permitNumberFolder(id: string, documents: CatalogPermit[]): CatalogFolder {
  if (documents.every(({ type }) => type === documents[0].type)) {
    return { id, title: id, attachments: documents.map((document) => document.id) };
  }
  return {
    id,
    title: id,
    children: documents.map(({ id: documentId, type, number }) => {
      const typeTitle = permitTypes[type] ?? 'Без типа';
      return {
        id: `document-${documentId}`,
        title: number ? `${typeTitle} — ${number}` : typeTitle,
        attachments: [documentId],
      };
    }),
  };
}
