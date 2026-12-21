/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { EntityId } from '../domain/shared/Identifiers';
import type { ProcessValuesSnapshot } from './ports/ProcessGovernanceRepository';
import { ScopedSnapshots } from './ScopedSnapshots';

export class ProcessSnapshotStore {
  private readonly snapshots = new ScopedSnapshots<ProcessValuesSnapshot>('latest');

  save(processId: EntityId, snapshot: ProcessValuesSnapshot, scope?: unknown): void {
    this.snapshots.save(String(processId), snapshot, scope);
  }

  take(processId: EntityId, scope?: unknown): ProcessValuesSnapshot | null {
    return this.snapshots.take(String(processId), scope);
  }
}
