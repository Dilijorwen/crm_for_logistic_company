/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { archiveTotals, type ArchiveNode, type ArchiveTotals } from '../../../../contracts/documentArchive';

export interface ArchiveBranch {
  node: ArchiveNode;
  path: string[];
  all: ArchiveTotals;
  chosen: ArchiveTotals;
  children: ArchiveBranch[];
  inherited: boolean;
}

function adjust(sum: ArchiveTotals, value: ArchiveTotals, multiplier: number) {
  sum.available += value.available * multiplier;
  sum.files += value.files * multiplier;
  sum.bytes += value.bytes * multiplier;
  sum.unknownSizes += value.unknownSizes * multiplier;
  sum.blocked += value.blocked * multiplier;
}

const empty = { available: 0, files: 0, bytes: 0, unknownSizes: 0, blocked: 0 };

// Unloaded pages inherit the parent checkbox. Only explicit changes need to cross the wire.
export function archiveSelection(root: ArchiveNode, path: string[], overrides: Map<string, boolean>) {
  const checked: string[] = [];
  const halfChecked: string[] = [];
  const branches = new Map<string, ArchiveBranch>();
  function visit(node: ArchiveNode, path: string[], inherited: boolean): ArchiveBranch {
    const include = overrides.get(node.id) ?? inherited;
    const children = (node.children ?? []).map((child) =>
      visit(child, child.folderKey ? [...path, child.folderKey] : path, include),
    );
    const all = !node.totals && children.length ? { ...empty } : archiveTotals(node);
    if (!node.totals) for (const child of children) adjust(all, child.all, 1);
    const chosen = { ...(include ? all : empty) };
    for (const child of children) {
      if (include) adjust(chosen, child.all, -1);
      adjust(chosen, child.chosen, 1);
    }
    if (chosen.available) (chosen.available === all.available ? checked : halfChecked).push(node.id);
    const branch = { node, path, all, chosen, children, inherited };
    branches.set(node.id, branch);
    return branch;
  }
  const tree = visit(root, path, false);
  function toggle(id: string, value: boolean) {
    const branch = branches.get(id);
    if (!branch) return overrides;
    const result = new Map(overrides);
    function clear(row: ArchiveBranch) {
      result.delete(row.node.id);
      row.children.forEach(clear);
    }
    clear(branch);
    if (branch.inherited !== value) result.set(id, value);
    return result;
  }
  return { tree, branches, toggle, checkedKeys: { checked, halfChecked } };
}

export function appendArchivePage(root: ArchiveNode, page: ArchiveNode): ArchiveNode {
  if (root.id === page.id) return { ...page, children: [...(root.children ?? []), ...(page.children ?? [])] };
  return root.children ? { ...root, children: root.children.map((child) => appendArchivePage(child, page)) } : root;
}
