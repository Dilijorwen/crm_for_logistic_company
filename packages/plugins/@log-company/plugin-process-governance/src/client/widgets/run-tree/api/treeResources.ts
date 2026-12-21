/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { asRecord } from '../../../shared/lib';
import {
  TREE_ENTITY_CONFIG,
  type EdgeInfo,
  type ProcessRecord,
  type TreeEntityConfig,
  type TreeEntityKind,
} from '../model/tree';

type HistoryRow = EdgeInfo & { new_value?: string };
type TreeRelation = TreeEntityConfig['parentRelation'] | TreeEntityConfig['childRelation'];

function normalizeHistoryTitle(value?: string) {
  return String(value || '')
    .replace(/^\s*\d+\s*-\s*/, '')
    .trim();
}

function historyNodeLabel(node: ProcessRecord, entityKind: TreeEntityKind): string {
  if (entityKind === 'run') return node.run_number == null ? 'Транспортное средство' : `ТС №${node.run_number}`;
  return node.title || String(node.id);
}

function getData<T>(response: unknown): T {
  const responseRecord = asRecord(response);
  const data = responseRecord.data;
  const dataRecord = asRecord(data);
  return (dataRecord.data ?? data ?? response) as T;
}

/** Limit reuse to one load. Separate branches can share a child, its descendants and its history. */
export function treeResources(api: Pick<APIClient, 'resource'>, entityKind: TreeEntityKind) {
  const config = TREE_ENTITY_CONFIG[entityKind];
  const relations = new Map<string, ProcessRecord[]>();
  const history = new Map<string, HistoryRow[]>();

  function projection() {
    return {
      appends: entityKind === 'run' ? ['createdBy', 'updatedBy', 'vehicle'] : ['createdBy', 'updatedBy'],
      fields:
        entityKind === 'run'
          ? ['id', 'run_number', 'registration_number_input', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']
          : ['id', 'title', 'status', 'process_number', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'],
    };
  }

  async function fetchProcess(id: string) {
    const response = await api
      .resource(config.collection)
      .get({ filterByTk: id, ...projection() }, { skipNotify: true });
    return getData<ProcessRecord>(response);
  }

  async function fetchRelated(id: string, relation: TreeRelation) {
    const key = relation + ':' + id;
    const cached = relations.get(key);
    if (cached) return cached;
    const response = await api
      .resource(`${config.collection}.${relation}`, id)
      .list({ pageSize: 100, ...projection() }, { skipNotify: true });
    const records = getData<ProcessRecord[]>(response) || [];
    relations.set(key, records);
    return records;
  }

  async function fetchEdgeInfo(
    parent: ProcessRecord,
    child: ProcessRecord,
    childParentCount: number,
  ): Promise<EdgeInfo> {
    const key = String(child.id);
    let rows = history.get(key);
    if (!rows) {
      try {
        const response = await api.resource(config.historyCollection).list(
          {
            filter: {
              [config.historyEntityField]: child.id,
              event_type: 'parent_added',
            },
            pageSize: 50,
            sort: ['-createdAt', '-id'],
            appends: ['createdBy'],
            fields: [config.historyEntityField, 'event_type', 'old_value', 'new_value', 'createdAt', 'createdBy'],
          },
          { skipNotify: true },
        );
        const page = getData<HistoryRow[]>(response);
        if (!Array.isArray(page) || page.some((row) => !row || typeof row !== 'object')) return {};
        rows = page;
        history.set(key, rows);
      } catch {
        return {};
      }
    }
    const expected = historyNodeLabel(parent, entityKind);
    const normalized = normalizeHistoryTitle(expected);
    const item =
      rows.find((row) => row.new_value === expected) ??
      rows.find((row) => normalizeHistoryTitle(row.new_value) === normalized) ??
      (childParentCount === 1 ? rows[0] : undefined);
    return { createdAt: item?.createdAt, createdBy: item?.createdBy };
  }

  return { fetchProcess, fetchRelated, fetchEdgeInfo };
}
