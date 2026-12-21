/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  extractIdentifier,
  normalizeIdentifiers,
  uniqueIdentifiers,
  type EntityId,
} from '../../domain/shared/Identifiers';
import { asRecord, type ResourceAction } from '../actionValues';

interface ParentSelection {
  childId: EntityId;
  parentIds: EntityId[];
}

export async function parentSelection(
  action: ResourceAction | undefined,
  existing: (id: EntityId) => Promise<EntityId[]>,
): Promise<ParentSelection | null> {
  const params = action?.params;
  const childId = extractIdentifier(action?.sourceId ?? params?.associatedIndex);
  if (childId === null || action?.actionName === 'remove') return null;

  const incoming = normalizeIdentifiers(params?.filterByTk ?? params?.filterByTks ?? params?.values);
  const parentIds =
    action?.actionName === 'add' ? uniqueIdentifiers([...(await existing(childId)), ...incoming]) : incoming;
  return { childId, parentIds };
}

export function* parentLinks(values: unknown, kind: 'run' | 'process'): Generator<ParentSelection> {
  for (const raw of Array.isArray(values) ? values : [values]) {
    const row = asRecord(raw);
    const childId = extractIdentifier(
      kind === 'run' ? row.child_run_id ?? row.childRunId : row.child_process_id ?? row.childProcessId,
    );
    const parentId = extractIdentifier(
      kind === 'run' ? row.parent_run_id ?? row.parentRunId : row.parent_process_id ?? row.parentProcessId,
    );
    if (childId !== null && parentId !== null) yield { childId, parentIds: [parentId] };
  }
}
