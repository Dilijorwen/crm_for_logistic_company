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
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NocoBaseDocumentJournal } from '../../infrastructure/persistence/nocobase/NocoBaseDocumentJournal';
import CreateJournal from '../20261217020000-document-integrity-events';

const run = process.env.PROCESS_DOCUMENTS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(run)('события сетевых документов в PostgreSQL', () => {
  const schema = `integrity_${randomUUID().replaceAll('-', '')}`;
  let database: Database;
  let journal: NocoBaseDocumentJournal;
  let migration: CreateJournal;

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
      schema,
    });
    database.on('afterConnect', async (client: { query(sql: string): Promise<unknown> }) => {
      await client.query(`set search_path to ${schema}`);
    });
    await database.sequelize.query(`create schema ${schema}`);
    migration = new CreateJournal({
      db: database,
      sequelize: database.sequelize,
      queryInterface: database.sequelize.getQueryInterface(),
    });
    await database.sequelize.query(`CREATE TABLE process_documents (
      id bigint PRIMARY KEY, storage_key text, title text, file_size bigint, mime_type text, "updatedAt" timestamptz,
      company_id bigint, company_area text, folder_id bigint);
      CREATE TABLE process_document_folders (id bigint PRIMARY KEY, company_id bigint, company_area text, title text, parent_folder_id bigint)`);
    await migration.up();
    journal = new NocoBaseDocumentJournal(database);
  });

  beforeEach(async () => {
    await database.sequelize.query('TRUNCATE process_documents, process_document_events, process_document_folders');
  });

  afterAll(async () => {
    if (database) {
      await database.sequelize.query(`drop schema if exists ${schema} cascade`);
      await database.close();
    }
  });

  it('проверяет только записи SMB и не пропускает большие ID на границе страницы', async () => {
    await database.sequelize
      .query(`INSERT INTO process_documents (id,storage_key) SELECT n, 'smb:' || n FROM generate_series(1,26) n;
      INSERT INTO process_documents (id,storage_key) VALUES (27, 'minio'), (9007199254740993,'smb:9007199254740993')`);
    expect(await journal.sharedIds()).toHaveLength(26);
    expect(await journal.sharedIds('25')).toEqual(['26', '9007199254740993']);
  });

  it('фиксирует только переходы статусов и откатывает записи вместе с изменением документа', async () => {
    const file = { target: 'file' as const, targetId: '9007199254740993', title: "Акт '1'.txt" };
    const write = (kind: 'missingFolder' | 'returned' | 'deleted') =>
      database.sequelize.transaction(async (tx) => {
        await journal.record('shipment:1', '7', [{ ...file, kind }], tx);
        if (kind === 'deleted') throw new Error('Откат');
      });
    await write('returned');
    await write('missingFolder');
    await write('missingFolder');
    await write('returned');
    await write('returned');
    await expect(write('deleted')).rejects.toThrow('Откат');
    const { events } = await journal.history();
    expect(events.map((e) => e.kind)).toEqual(['returned', 'missingFolder']);
    expect(events[0]).toMatchObject({ ...file, actorId: '7' });
    expect((await journal.history(events[0].id)).events).toEqual([events[1]]);
  });
});
