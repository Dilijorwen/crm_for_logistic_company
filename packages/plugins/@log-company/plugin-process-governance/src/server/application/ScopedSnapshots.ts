/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

const MAX_FALLBACK_SNAPSHOTS = 1_000;

export class ScopedSnapshots<T> {
  constructor(private readonly keep: 'first' | 'latest') {}

  private readonly fallbackSnapshots = new Map<string, T>();
  private readonly scopedSnapshots = new WeakMap<object, Map<string, T>>();

  save(key: string, snapshot: T, scope?: unknown): void {
    const snapshots = this.snapshotsFor(scope);
    if (this.keep === 'first' && snapshots.has(key)) {
      return;
    }
    snapshots.delete(key);
    snapshots.set(key, snapshot);
    if (snapshots === this.fallbackSnapshots && snapshots.size > MAX_FALLBACK_SNAPSHOTS) {
      const oldestKey = snapshots.keys().next().value;
      if (oldestKey !== undefined) {
        snapshots.delete(oldestKey);
      }
    }
  }

  take(key: string, scope?: unknown): T | null {
    const snapshots = this.snapshotsFor(scope);
    const snapshot = snapshots.get(key) ?? null;
    snapshots.delete(key);
    return snapshot;
  }

  private snapshotsFor(scope?: unknown): Map<string, T> {
    if ((typeof scope !== 'object' || scope === null) && typeof scope !== 'function') {
      return this.fallbackSnapshots;
    }
    const objectScope = scope as object;
    const existing = this.scopedSnapshots.get(objectScope);
    if (existing) {
      return existing;
    }
    const snapshots = new Map<string, T>();
    this.scopedSnapshots.set(objectScope, snapshots);
    return snapshots;
  }
}
