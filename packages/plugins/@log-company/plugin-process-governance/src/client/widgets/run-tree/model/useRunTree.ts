/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { asRecord, isEmptyResourceKey } from '../../../shared/lib';
import { treeResources } from '../api/treeResources';
import {
  MAX_DEPTH,
  TREE_ENTITY_CONFIG,
  edgeKey,
  treeAncestors,
  treeRoots,
  uniqueSorted,
  type ProcessRecord,
  type ProcessResourceKey,
  type TreeData,
  type TreeEntityKind,
} from './tree';

type LoadDirection = 'up' | 'down' | 'both';

function getErrorText(error: unknown, fallback: string): string {
  const errorRecord = asRecord(error);
  const responseData = asRecord(asRecord(errorRecord.response).data);
  const errors = Array.isArray(responseData.errors) ? responseData.errors : [];
  return String(asRecord(errors[0]).message || errorRecord.message || fallback);
}

async function loadTree(
  api: ReturnType<typeof useAPIClient>,
  entityKind: TreeEntityKind,
  rootKey: string,
  cancelled: () => boolean,
): Promise<TreeData> {
  const config = TREE_ENTITY_CONFIG[entityKind];
  const { fetchProcess, fetchRelated, fetchEdgeInfo } = treeResources(api, entityKind);
  const nextData: TreeData = {
    nodes: new Map(),
    parentsByChild: new Map(),
    childrenByParent: new Map(),
    edgeInfo: new Map(),
    warnings: [],
  };

  const addNode = (node: ProcessRecord) => {
    if (!isEmptyResourceKey(node?.id)) {
      nextData.nodes.set(String(node.id), node);
    }
  };
  const addEdge = (parentId: string, childId: string) => {
    nextData.childrenByParent.set(
      parentId,
      uniqueSorted([...(nextData.childrenByParent.get(parentId) || []), childId], nextData.nodes),
    );
    nextData.parentsByChild.set(
      childId,
      uniqueSorted([...(nextData.parentsByChild.get(childId) || []), parentId], nextData.nodes),
    );
  };

  const visit = async (id: string, direction: LoadDirection, depth: number, path: string[]) => {
    if (cancelled()) return;
    if (depth > MAX_DEPTH) {
      nextData.warnings.push('Отображение остановлено: превышена допустимая глубина дерева.');
      return;
    }
    if (path.includes(id)) {
      return;
    }

    if (!nextData.nodes.has(id)) {
      try {
        addNode(await fetchProcess(id));
      } catch {
        addNode({ id, title: config.inaccessibleLabel, inaccessible: true });
        return;
      }
    }

    const nextPath = [...path, id];
    const directions = direction === 'both' ? (['up', 'down'] as const) : [direction];
    for (const step of directions) {
      if (cancelled()) return;
      try {
        const up = step === 'up';
        const records = await fetchRelated(id, up ? config.parentRelation : config.childRelation);
        for (const record of records) {
          addNode(record);
          if (up) addEdge(String(record.id), id);
          else addEdge(id, String(record.id));
        }
        for (const record of records) await visit(String(record.id), step, depth + 1, nextPath);
      } catch {
        nextData.warnings.push(config.inaccessibleLabel);
      }
    }
  };

  await visit(rootKey, 'both', 0, []);

  for (const rootId of treeRoots(nextData, rootKey)) {
    await visit(rootId, 'down', 0, []);
  }

  const edgePairs = Array.from(nextData.childrenByParent.entries()).flatMap(([parentId, children]) =>
    children.map((childId) => [parentId, childId] as const),
  );
  for (const [parentId, childId] of edgePairs) {
    if (cancelled()) break;
    const parent = nextData.nodes.get(parentId);
    const child = nextData.nodes.get(childId);
    if (!parent || !child || parent.inaccessible || child.inaccessible) {
      continue;
    }
    const childParentCount = nextData.parentsByChild.get(childId)?.length || 0;
    nextData.edgeInfo.set(edgeKey(parentId, childId), await fetchEdgeInfo(parent, child, childParentCount));
  }

  nextData.parentsByChild.forEach((ids, id) => nextData.parentsByChild.set(id, uniqueSorted(ids, nextData.nodes)));
  nextData.childrenByParent.forEach((ids, id) => nextData.childrenByParent.set(id, uniqueSorted(ids, nextData.nodes)));
  return nextData;
}

export function useRunTree(entityKind: TreeEntityKind, processKey: ProcessResourceKey | undefined) {
  const api = useAPIClient();
  const [treeData, setTreeData] = useState<TreeData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const reset = useCallback(() => {
    setTreeData(null);
    setError(null);
    setCollapsed({});
  }, []);

  useEffect(() => {
    reset();
    if (isEmptyResourceKey(processKey)) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    async function refresh() {
      try {
        const tree = await loadTree(api, entityKind, String(processKey), () => cancelled);
        if (!cancelled) setTreeData(tree);
      } catch (error) {
        if (!cancelled) setError(getErrorText(error, TREE_ENTITY_CONFIG[entityKind].loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    refresh();
    return () => {
      cancelled = true;
    };
  }, [api, entityKind, processKey, reset]);

  const rootIds = useMemo(() => (treeData ? treeRoots(treeData, String(processKey)) : []), [processKey, treeData]);
  const expandedAncestorIds = useMemo(
    () => (treeData ? treeAncestors(treeData, String(processKey)) : new Set<string>()),
    [processKey, treeData],
  );
  const toggleNode = useCallback((id: string) => {
    setCollapsed((current) => ({ ...current, [id]: !current[id] }));
  }, []);

  return { treeData, loading, error, collapsed, rootIds, expandedAncestorIds, reset, toggleNode };
}
