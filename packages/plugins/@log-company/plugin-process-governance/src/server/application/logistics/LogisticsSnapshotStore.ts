/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { LogisticsEntityKind } from '../../domain/logistics/LogisticsHistory';
import type { EntityId } from '../../domain/shared/Identifiers';
import type { LogisticsValuesSnapshot } from './ports/LogisticsRepository';
import { ScopedSnapshots } from '../ScopedSnapshots';

export class LogisticsSnapshotStore {
  private readonly snapshots = new ScopedSnapshots<LogisticsValuesSnapshot>('first');

  save(entityKind: LogisticsEntityKind, entityId: EntityId, snapshot: LogisticsValuesSnapshot, scope?: unknown): void {
    this.snapshots.save(this.key(entityKind, entityId), snapshot, scope);
  }

  take(entityKind: LogisticsEntityKind, entityId: EntityId, scope?: unknown): LogisticsValuesSnapshot | null {
    return this.snapshots.take(this.key(entityKind, entityId), scope);
  }

  private key(entityKind: LogisticsEntityKind, entityId: EntityId): string {
    return `${entityKind}:${String(entityId)}`;
  }
}
