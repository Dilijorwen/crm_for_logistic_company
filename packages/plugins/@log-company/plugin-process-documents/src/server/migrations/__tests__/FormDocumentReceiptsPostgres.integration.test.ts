/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomUUID } from 'node:crypto';
import { Database } from '@nocobase/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NocoBaseFormDocumentReceipts } from '../../infrastructure/persistence/nocobase/NocoBaseFormDocumentReceipts';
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
