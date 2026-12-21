/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import dayjs from 'dayjs';

const PROCESS_COLLECTION = 'customs_processes';
const HISTORY_COLLECTION = 'process_history';
const RUN_COLLECTION = 'transport_runs';
const RUN_HISTORY_COLLECTION = 'transport_run_history';
export const MAX_DEPTH = 20;

export type ProcessResourceKey = string | number;
export type TreeEntityKind = 'process' | 'run';

export type TreeEntityConfig = {
  collection: string;
  historyCollection: string;
  parentRelation: 'parent_processes' | 'parent_runs';
  childRelation: 'child_processes' | 'child_runs';
  historyEntityField: 'process_id' | 'transport_run_id';
  heading: string;
  currentLabel: string;
  missingLabel: string;
  inaccessibleLabel: string;
  loadError: string;
};

export const TREE_ENTITY_CONFIG: Record<TreeEntityKind, TreeEntityConfig> = {
  process: {
    collection: PROCESS_COLLECTION,
    historyCollection: HISTORY_COLLECTION,
    parentRelation: 'parent_processes',
    childRelation: 'child_processes',
    historyEntityField: 'process_id',
    heading: 'Дерево процессов',
    currentLabel: 'Текущий процесс',
    missingLabel: 'Сначала сохраните процесс, чтобы увидеть дерево связей.',
    inaccessibleLabel: 'Нет доступа к связанному процессу',
    loadError: 'Не удалось загрузить дерево процессов',
  },
  run: {
    collection: RUN_COLLECTION,
    historyCollection: RUN_HISTORY_COLLECTION,
    parentRelation: 'parent_runs',
    childRelation: 'child_runs',
    historyEntityField: 'transport_run_id',
    heading: 'Дерево ТС',
    currentLabel: 'Текущее ТС',
    missingLabel: 'Сначала сохраните ТС, чтобы увидеть дерево связей.',
    inaccessibleLabel: 'Нет доступа к связанному ТС',
    loadError: 'Не удалось загрузить дерево ТС',
  },
};

export type UserRecord = {
  id?: string | number;
  nickname?: string;
  username?: string;
};

export type ProcessRecord = {
  id: string | number;
  title?: string;
  status?: string;
  process_number?: number;
  run_number?: number;
  registration_number_input?: string;
  vehicle?: { registration_number?: string };
  createdAt?: string;
  updatedAt?: string;
  createdBy?: UserRecord;
  updatedBy?: UserRecord;
  inaccessible?: boolean;
};

export type EdgeInfo = {
  createdAt?: string;
  createdBy?: UserRecord;
};

export type TreeData = {
  nodes: Map<string, ProcessRecord>;
  parentsByChild: Map<string, string[]>;
  childrenByParent: Map<string, string[]>;
  edgeInfo: Map<string, EdgeInfo>;
  warnings: string[];
};

export function edgeKey(parentId: string, childId: string) {
  return `${parentId}->${childId}`;
}

export function uniqueSorted(ids: string[], nodes: Map<string, ProcessRecord>) {
  const unique = Array.from(new Set(ids));
  return unique.sort((left, right) => {
    const leftNode = nodes.get(left);
    const rightNode = nodes.get(right);
    const numberDiff =
      Number(leftNode?.process_number || leftNode?.run_number || Number.MAX_SAFE_INTEGER) -
      Number(rightNode?.process_number || rightNode?.run_number || Number.MAX_SAFE_INTEGER);
    if (numberDiff !== 0) {
      return numberDiff;
    }
    const timeDiff = dayjs(leftNode?.createdAt || 0).valueOf() - dayjs(rightNode?.createdAt || 0).valueOf();
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return left.localeCompare(right);
  });
}

export function treeRoots(tree: TreeData, current: string) {
  const roots = Array.from(tree.nodes.keys()).filter((id) => !tree.parentsByChild.get(id)?.length);
  return roots.length ? uniqueSorted(roots, tree.nodes) : [current];
}

export function treeAncestors(tree: TreeData, current: string) {
  const ancestors = new Set<string>();
  const pending = [current];
  for (let index = 0; index < pending.length; index++) {
    const id = pending[index];
    for (const parent of tree.parentsByChild.get(id) ?? []) {
      if (ancestors.has(parent)) continue;
      ancestors.add(parent);
      pending.push(parent);
    }
  }
  return ancestors;
}
