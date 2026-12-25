/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';

interface StorageTransactionCheck {
  transactionId: string;
  readStatus(): Promise<'committed' | 'aborted' | 'unknown'>;
}

// Sequelize 6 may run afterCommit even if COMMIT failed. Only the primary knows the outcome.
export async function watchStorageTransaction(
  database: Database,
  transaction: Transaction,
): Promise<StorageTransactionCheck> {
  const [rows] = await database.sequelize.query('SELECT pg_current_xact_id()::text AS xid', { transaction });
  const xid = (rows[0] as { xid?: string })?.xid;
  if (!xid) throw new Error('Не удалось определить номер транзакции файлов.');
  return {
    transactionId: xid,
    readStatus: async () => {
      const [result] = await database.sequelize.query('SELECT pg_xact_status(CAST($1 AS xid8)) AS status', {
        bind: [xid],
        transaction: null,
        useMaster: true,
      });
      const status = (result[0] as { status?: string })?.status;
      return status === 'committed' || status === 'aborted' ? status : 'unknown';
    },
  };
}

export async function withStorageTransaction<T>(
  database: Database,
  work: (transaction: Transaction) => Promise<T>,
  onRollback: () => Promise<void>,
): Promise<T> {
  let completed: { result: T; check?: StorageTransactionCheck } | undefined;
  try {
    return await database.sequelize.transaction(async (transaction) => {
      const check =
        database.sequelize.getDialect() === 'postgres'
          ? await watchStorageTransaction(database, transaction)
          : undefined;
      const result = await work(transaction);
      completed = { result, check };
      return result;
    });
  } catch (error) {
    if (completed) {
      const { check, result } = completed;
      const status = await check?.readStatus().catch(() => 'unknown');
      if (status === 'committed') return result;
      if (status !== 'aborted') {
        database.logger.error('Исход транзакции не подтверждён. Файлы оставлены для сверки.', {
          transactionId: check?.transactionId,
        });
        throw error;
      }
    }
    await onRollback();
    throw error;
  }
}
