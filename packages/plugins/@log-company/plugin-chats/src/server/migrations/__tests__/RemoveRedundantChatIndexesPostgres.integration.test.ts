/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, type Database, type MigrationContext } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import chatsCollection from '../../collections/chats';
import attachmentsCollection from '../../collections/chatMessageAttachments';
import RemoveRedundantChatIndexes from '../20261129010000-remove-redundant-chat-indexes';

const enabled = process.env.CHAT_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(enabled)('redundant chat indexes PostgreSQL migration', () => {
  let database: Database;
  let migration: RemoveRedundantChatIndexes;

  beforeAll(async () => {
    if (!process.env.DB_TEST_PREFIX?.startsWith('chat_test'))
      throw new Error('An isolated chat_test prefix is required.');
    database = await createMockDatabase();
    database.collection(chatsCollection);
    database.collection(attachmentsCollection);
    await database.sync();
    await database.sequelize.query('CREATE TABLE collections(name text PRIMARY KEY, options jsonb)');
    migration = new RemoveRedundantChatIndexes({ db: database } as MigrationContext);
  });

  beforeEach(async () => {
    await database.sequelize.query(`
      TRUNCATE chats, chat_message_attachments, collections;
      INSERT INTO collections VALUES
        ('chats', '{"unrelated":true,"indexes":[{"name":"chats_direct_key_unique","fields":["direct_key"],"unique":true,"type":"","parser":null},{"name":"custom_index","fields":["title"]}]}'),
        ('chat_message_attachments', '{"unrelated":true,"indexes":[{"name":"chat_message_attachments_storage_key_unique","fields":["storage_key"],"unique":true}]}');
      CREATE UNIQUE INDEX IF NOT EXISTS chats_direct_key_unique ON chats(direct_key);
      CREATE UNIQUE INDEX IF NOT EXISTS chat_message_attachments_storage_key_unique ON chat_message_attachments(storage_key);
    `);
  });

  afterAll(async () => {
    if (database) await database.close();
  });

  async function indexNames() {
    const [rows] = await database.sequelize.query(`SELECT indexname FROM pg_indexes
      WHERE schemaname = current_schema() AND tablename IN ('chats', 'chat_message_attachments')`);
    return (rows as Array<{ indexname: string }>).map((row) => row.indexname);
  }

  it('removes only duplicate indexes and preserves data and uniqueness after another sync', async () => {
    await database.sequelize.query(`
      INSERT INTO chats(id, type, direct_key, created_at, updated_at) VALUES (1, 'direct', 'a:b', now(), now());
      INSERT INTO chat_message_attachments(id, message_id, storage_key, file_name, mime_type, size, created_at)
        VALUES (1, 1, 'chats/test.pdf', 'test.pdf', 'application/pdf', 1, now());
    `);
    await migration.up();
    await migration.up();
    await database.sync({ alter: { drop: false } });
    const names = await indexNames();
    expect(names).toContain('chats_direct_key_key');
    expect(names).toContain('chat_message_attachments_storage_key_key');
    expect(names).not.toContain('chats_direct_key_unique');
    expect(names).not.toContain('chat_message_attachments_storage_key_unique');
    const [metadataRows] = await database.sequelize.query('SELECT name, options FROM collections ORDER BY name');
    expect(metadataRows).toEqual([
      { name: 'chat_message_attachments', options: { unrelated: true, indexes: [] } },
      { name: 'chats', options: { unrelated: true, indexes: [{ name: 'custom_index', fields: ['title'] }] } },
    ]);
    const [uniqueIndexes] = await database.sequelize.query(`
      SELECT table_class.relname AS table_name, count(*)::integer AS count FROM pg_index index_definition
      JOIN pg_class table_class ON table_class.oid = index_definition.indrelid
      WHERE index_definition.indisunique AND NOT index_definition.indisprimary
        AND table_class.relnamespace = current_schema()::regnamespace
        AND table_class.relname IN ('chats', 'chat_message_attachments') GROUP BY table_class.relname
    `);
    expect(uniqueIndexes).toEqual(
      expect.arrayContaining([
        { table_name: 'chats', count: 1 },
        { table_name: 'chat_message_attachments', count: 1 },
      ]),
    );
    const [rows] = await database.sequelize.query('SELECT direct_key FROM chats WHERE id = 1');
    expect(rows).toEqual([{ direct_key: 'a:b' }]);
    await expect(
      database.sequelize.query(`INSERT INTO chats(id, type, direct_key, created_at, updated_at)
      VALUES (2, 'direct', 'a:b', now(), now())`),
    ).rejects.toThrow();
    await expect(
      database.sequelize
        .query(`INSERT INTO chat_message_attachments(id, message_id, storage_key, file_name, mime_type, size, created_at)
      VALUES (2, 1, 'chats/test.pdf', 'test.pdf', 'application/pdf', 1, now())`),
    ).rejects.toThrow();
  });

  it('keeps the standalone unique index when no constraint enforces the same uniqueness', async () => {
    await database.sequelize.query('ALTER TABLE chats DROP CONSTRAINT chats_direct_key_key');
    try {
      await migration.up();
      expect(await indexNames()).toContain('chats_direct_key_unique');
    } finally {
      await database.sequelize.query('ALTER TABLE chats ADD CONSTRAINT chats_direct_key_key UNIQUE(direct_key)');
    }
  });

  it('does not replace immediate uniqueness with a deferred constraint', async () => {
    await database.sequelize.query(`ALTER TABLE chats DROP CONSTRAINT chats_direct_key_key;
      ALTER TABLE chats ADD CONSTRAINT chats_direct_key_key UNIQUE(direct_key) DEFERRABLE INITIALLY DEFERRED`);
    try {
      await migration.up();
      expect(await indexNames()).toContain('chats_direct_key_unique');
    } finally {
      await database.sequelize.query(`ALTER TABLE chats DROP CONSTRAINT chats_direct_key_key;
        ALTER TABLE chats ADD CONSTRAINT chats_direct_key_key UNIQUE(direct_key)`);
    }
  });

  it('restores the original standalone indexes on rollback', async () => {
    await migration.up();
    await migration.down();
    expect(await indexNames()).toContain('chats_direct_key_unique');
    expect(await indexNames()).toContain('chat_message_attachments_storage_key_unique');
    await migration.up();
    expect(await indexNames()).not.toContain('chats_direct_key_unique');
  });

  it('repairs stale metadata even when the redundant physical index was already removed', async () => {
    await database.sequelize.query('DROP INDEX chats_direct_key_unique');
    await migration.up();
    const [rows] = await database.sequelize.query(
      "SELECT options->'indexes' AS indexes FROM collections WHERE name = 'chats'",
    );
    expect(rows).toEqual([{ indexes: [{ name: 'custom_index', fields: ['title'] }] }]);
  });

  it('preserves customized metadata with different index semantics', async () => {
    await database.sequelize.query(`UPDATE collections SET options = jsonb_set(options, '{indexes}',
      '[{"name":"chats_direct_key_unique","fields":["direct_key"],"unique":true,"where":{"type":"direct"}}]')
      WHERE name = 'chats'`);
    await migration.up();
    const [rows] = await database.sequelize.query(
      "SELECT options->'indexes' AS indexes FROM collections WHERE name = 'chats'",
    );
    expect(rows).toEqual([
      {
        indexes: [{ name: 'chats_direct_key_unique', fields: ['direct_key'], unique: true, where: { type: 'direct' } }],
      },
    ]);
  });
});
