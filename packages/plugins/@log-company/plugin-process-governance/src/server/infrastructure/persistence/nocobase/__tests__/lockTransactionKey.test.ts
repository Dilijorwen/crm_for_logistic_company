/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { lockTransactionKey } from '../lockTransactionKey';

describe('PostgreSQL transaction locks', () => {
  it('only locks a parameterized key inside the supplied PostgreSQL transaction', async () => {
    const query = vi.fn();
    const getDialect = vi.fn(() => 'postgres');
    const db = { sequelize: { getDialect, query } } as unknown as Database;
    const transaction = {} as Transaction;
    const key = 'log-company-vehicle:AB123';

    await lockTransactionKey(db, key);
    getDialect.mockReturnValueOnce('sqlite');
    await lockTransactionKey(db, key, transaction);
    expect(query).not.toHaveBeenCalled();

    await lockTransactionKey(db, key, transaction);
    expect(query).toHaveBeenCalledWith(expect.stringMatching(/pg_advisory_xact_lock\(hashtext\(:key\)\)/), {
      replacements: { key },
      transaction,
    });
  });
});
