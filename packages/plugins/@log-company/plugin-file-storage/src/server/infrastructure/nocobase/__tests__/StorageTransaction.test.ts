/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { expect, it, vi } from 'vitest';
import { withStorageTransaction } from '../StorageTransaction';

function fixture() {
  const logger = { error: vi.fn() };
  const transaction = {};
  const lostResponse = new Error('Потерян ответ БД');
  const rollback = vi.fn().mockResolvedValue(undefined);
  const query = vi.fn().mockResolvedValueOnce([[{ xid: '7' }]]);
  const database = {
    logger,
    sequelize: {
      getDialect: () => 'postgres',
      query,
      transaction: async (work: (tx: object) => Promise<unknown>) => {
        await work(transaction);
        throw lostResponse;
      },
    },
  } as unknown as Database;
  return { database, logger, transaction, lostResponse, rollback, query };
}

it('сверяет транзакцию на основном сервере после потери подтверждения и сохраняет даже пустой результат', async () => {
  const { database, transaction, rollback, query } = fixture();
  query.mockResolvedValueOnce([[{ status: 'committed' }]]);
  const work = vi.fn().mockResolvedValue(undefined);
  await expect(withStorageTransaction(database, work, rollback)).resolves.toBeUndefined();
  expect(work).toHaveBeenCalledWith(transaction);
  expect(work).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenNthCalledWith(2, expect.stringContaining('pg_xact_status'), {
    bind: ['7'],
    transaction: null,
    useMaster: true,
  });
  expect(rollback).not.toHaveBeenCalled();
});

it('при недоступности основной БД сохраняет файлы и исходную ошибку, записывает номер транзакции', async () => {
  const { database, logger, query, rollback, lostResponse } = fixture();
  query.mockRejectedValueOnce(new Error('БД недоступна'));
  await expect(withStorageTransaction(database, async () => 1, rollback)).rejects.toBe(lostResponse);
  expect(rollback).not.toHaveBeenCalled();
  expect(logger.error).toHaveBeenCalledWith(expect.any(String), { transactionId: '7' });
});

it('не отправляет повторный запрос в БД для отката при ошибке до COMMIT', async () => {
  const { database, query, rollback } = fixture();
  const error = new Error('Сбой загрузки');
  await expect(
    withStorageTransaction(
      database,
      async () => {
        throw error;
      },
      rollback,
    ),
  ).rejects.toBe(error);
  expect(rollback).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(1);
});
