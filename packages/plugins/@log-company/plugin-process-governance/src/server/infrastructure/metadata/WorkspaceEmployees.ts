/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { WorkspaceFlowTree } from './LogisticsWorkspaceNativeModels';
import { workspaceSelectorUpdate } from './WorkspaceSelectorScopes';

type LayoutRow = { cells: { items?: string[]; rows?: LayoutRow[] }[] };
type Layout = { rows?: LayoutRow[] };
type Grid = { rows?: Record<string, string[][]>; layout?: Layout };

function fieldPath(item: WorkspaceFlowTree) {
  return (item.stepParams?.fieldSettings as { init?: { fieldPath?: string } })?.init?.fieldPath;
}

function insertBefore(grid: WorkspaceFlowTree, anchor: string, uid: string) {
  function insert(items: string[]) {
    const index = items.indexOf(anchor);
    if (index >= 0 && !items.includes(uid)) items.splice(index, 0, uid);
  }
  function visit(rows: LayoutRow[] = []) {
    for (const row of rows)
      for (const cell of row.cells) {
        if (cell.items) insert(cell.items);
        if (cell.rows) visit(cell.rows);
      }
  }
  const layout = (grid.stepParams?.gridSettings as { grid?: Grid })?.grid;
  for (const row of Object.values(layout?.rows ?? {})) row.forEach(insert);
  visit(layout?.layout?.rows);
  visit((grid.props?.layout as Layout)?.rows);
}

// Retain the original many-to-many nodes, their IDs and user-defined scopes.
export function configureWorkspaceEmployees(grid: WorkspaceFlowTree) {
  const items = grid.subModels?.items;
  const added: WorkspaceFlowTree[] = [];
  const updated: WorkspaceFlowTree[] = [];
  if (!Array.isArray(items)) return { added, updated };
  for (const role of ['manager', 'declarant']) {
    const additional = items.find((item) => fieldPath(item) === role + 's');
    const select = additional?.subModels?.field;
    if (!additional || !select || Array.isArray(select)) continue;
    if (select.use === 'RecordSelectFieldModel') {
      select.use = 'LogisticsWorkspaceScopedSelectFieldModel';
      updated.push(select);
    }
    if (items.some((item) => fieldPath(item) === role)) continue;
    const uid = grid.uid + role;
    const settings = select.stepParams?.selectSettings as { dataScope?: unknown } | undefined;
    const field: WorkspaceFlowTree = {
      uid: uid + 'input',
      use: 'LogisticsWorkspaceScopedSelectFieldModel',
      parentId: uid,
      subKey: 'field',
      subType: 'object',
      ...(settings?.dataScope ? { stepParams: { selectSettings: { dataScope: settings.dataScope } } } : {}),
    };
    const primary: WorkspaceFlowTree = {
      uid,
      use: 'FormItemModel',
      parentId: grid.uid,
      subKey: 'items',
      subType: 'array',
      stepParams: {
        fieldSettings: { init: { dataSourceKey: 'main', collectionName: 'transport_runs', fieldPath: role } },
      },
      subModels: { field },
    };
    Object.assign(field, workspaceSelectorUpdate(primary));
    items.splice(items.indexOf(additional), 0, primary);
    insertBefore(grid, additional.uid, uid);
    added.push(primary);
  }
  return { added, updated };
}
