/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to https://www.nocobase.com/agreement.
 */

import type { TableBlockModel } from '@nocobase/client';

export const workspaceSections = [
  { key: 'active', label: 'Действующие' },
  { key: 'archived', label: 'Архив' },
  { key: 'resumed', label: 'Возобновлённые' },
] as const;

export type WorkspaceSection = (typeof workspaceSections)[number]['key'];
export type ManualWorkspaceSection = Exclude<WorkspaceSection, 'resumed'>;

const SECTION_FILTER = 'permitDocumentsWorkspaceSection';
const currentSections = new WeakMap<TableBlockModel['resource'], WorkspaceSection>();

export function getWorkspaceSection(table: TableBlockModel): WorkspaceSection {
  return currentSections.get(table.resource) ?? 'active';
}

export function setWorkspaceSection(table: TableBlockModel, section: WorkspaceSection): void {
  table.resource.addFilterGroup(SECTION_FILTER, { workspace_section: { $eq: section } });
  table.setFilterActive(SECTION_FILTER, true);
  currentSections.set(table.resource, section);
}

export function initializeWorkspaceSection(table: TableBlockModel): void {
  if (!currentSections.has(table.resource)) setWorkspaceSection(table, 'active');
}
