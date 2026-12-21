/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import { ProcessSnapshotStore } from '../ProcessSnapshotStore';

describe('ProcessSnapshotStore', () => {
  it('isolates concurrent snapshots of the same process by operation scope', () => {
    const store = new ProcessSnapshotStore();
    const firstOperation = {};
    const secondOperation = {};

    store.save(10, { status: 'before-first' }, firstOperation);
    store.save(10, { status: 'before-second' }, secondOperation);

    expect(store.take(10, firstOperation)).toEqual({ status: 'before-first' });
    expect(store.take(10, secondOperation)).toEqual({ status: 'before-second' });
  });

  it('keeps the most recent process values and evicts the oldest fallback snapshot', () => {
    const store = new ProcessSnapshotStore();
    for (let id = 1; id <= 1000; id++) {
      store.save(id, { title: String(id) });
    }
    store.save(1, { title: 'Updated' });
    store.save(1001, { title: 'New' });

    expect(store.take('1')).toEqual({ title: 'Updated' });
    expect(store.take(2)).toBeNull();
    expect(store.take(1001)).toEqual({ title: 'New' });
  });

  it('removes a snapshot after it is consumed', () => {
    const store = new ProcessSnapshotStore();
    const operation = {};
    store.save('process-1', { title: 'До изменения' }, operation);

    expect(store.take('process-1', operation)).toEqual({ title: 'До изменения' });
    expect(store.take('process-1', operation)).toBeNull();
  });
});
