/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomUUID } from 'node:crypto';
import { Database, type Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NocoBaseFormDocumentReceipts } from '../../infrastructure/persistence/nocobase/NocoBaseFormDocumentReceipts';
import { NocoBaseProcessDocumentsRepository } from '../../infrastructure/persistence/nocobase/NocoBaseProcessDocumentsRepository';
import CreateDraftReceipts from '../20261129121000-form-document-draft-receipts';

const run = process.env.PROCESS_DOCUMENTS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(run)('использование токенов черновика в PostgreSQL', () => {
  let database: Database;
  let receipts: NocoBaseFormDocumentReceipts;
  let migration: CreateDraftReceipts;

  beforeAll(async () => {
    const name = process.env.DB_DATABASE ?? '';
    if (
      !name.startsWith('process_documents_test_') ||
      !process.env.DB_TEST_PREFIX?.startsWith('process_documents_test')
    ) {
      throw new Error('Тесту нужна отдельная база process_documents_test_.');
    }
    database = new Database({
      dialect: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? '5432'),
      username: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: name,
      logging: false,
    });
    migration = new CreateDraftReceipts({
      db: database,
      sequelize: database.sequelize,
      queryInterface: database.sequelize.getQueryInterface(),
    });
    await migration.up();
    receipts = new NocoBaseFormDocumentReceipts(database);
  });

  afterAll(async () => {
    await migration?.down();
    await database?.close();
  });

  it('различает незавершённую, отменённую и подтверждённую транзакции на основном сервере', async () => {
    const first = await database.sequelize.transaction();
    let firstCheck: Awaited<ReturnType<typeof receipts.watch>>;
    try {
      firstCheck = await receipts.watch(first);
      expect(await firstCheck.readStatus()).toBe('unknown');
    } finally {
      await first.rollback();
    }
    expect(await firstCheck.readStatus()).toBe('aborted');
    const secondCheck = await database.sequelize.transaction((transaction) => receipts.watch(transaction));
    expect(secondCheck.transactionId).not.toBe(firstCheck.transactionId);
    expect(await secondCheck.readStatus()).toBe('committed');
    expect(await firstCheck.readStatus()).toBe('aborted');
  });

  it('отклоняет SAVEPOINT до изменения файлов, так как его откат не отменяет внешнюю транзакцию', async () => {
    await database.sequelize.transaction(async (parent) => {
      await expect(
        database.sequelize.transaction({ transaction: parent }, (nested) => receipts.watch(nested)),
      ).rejects.toMatchObject({ code: 'FORM_DRAFT_BUSY' });
    });
  });

  it('сохраняет файл при ошибке после фиксации и очищает его при отказе отложенного ограничения', async () => {
    const repository = new NocoBaseProcessDocumentsRepository({ db: database } as Plugin);
    const token = randomUUID();
    const entry = { token, expires: Date.now() + 60_000 };
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const saved = await repository.withTransaction(async (tx) => {
      await receipts.claim([entry], tx);
      tx.afterCommit?.(() => {
        throw new Error('Потерян ответ');
      });
      return token;
    }, cleanup);
    expect(saved).toBe(token);
    expect(cleanup).not.toHaveBeenCalled();
    await expect(database.sequelize.transaction((tx) => receipts.claim([entry], tx))).rejects.toMatchObject({
      code: 'FORM_DRAFT_EXPIRED',
    });

    await expect(
      repository.withTransaction(async (tx) => {
        await database.sequelize.query(
          'CREATE TEMP TABLE pending_files (id integer UNIQUE DEFERRABLE INITIALLY DEFERRED) ON COMMIT DROP',
          { transaction: tx as Transaction },
        );
        await database.sequelize.query('INSERT INTO pending_files VALUES (1), (1)', { transaction: tx as Transaction });
      }, cleanup),
    ).rejects.toMatchObject({ original: { code: '23505' } });
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('повторно разрешает только несохранённый черновик после отката', async () => {
    const entries = [randomUUID(), randomUUID()].map((token) => ({ token, expires: Date.now() + 60_000 }));
    await expect(
      database.sequelize.transaction(async (transaction) => {
        await receipts.claim(entries, transaction);
        throw new Error('Отмена сохранения');
      }),
    ).rejects.toThrow('Отмена сохранения');

    await database.sequelize.transaction((transaction) => receipts.claim(entries, transaction));
    await expect(
      database.sequelize.transaction((transaction) => receipts.claim(entries, transaction)),
    ).rejects.toMatchObject({ code: 'FORM_DRAFT_EXPIRED' });
  });
});
