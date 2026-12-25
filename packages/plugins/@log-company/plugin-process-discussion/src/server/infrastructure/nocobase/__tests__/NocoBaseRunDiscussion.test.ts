/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DiscussionSources } from '../DiscussionSources';
import ProcessDiscussionMigration from '../../../migrations/20261216021000-process-discussion';
import { createMockDatabase, type Transaction } from '@nocobase/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import runComments from '../../../collections/transportRunComments';
import { NocoBaseRunDiscussion, type RunDiscussionContext } from '../NocoBaseRunDiscussion';
import type { DiscussionAttachmentTransaction } from '../../../application/ports/DiscussionAttachmentRepository';

type TestDatabase = Awaited<ReturnType<typeof createMockDatabase>>;
let db: TestDatabase;
const usePostgres =
  process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' &&
  process.env.DB_DIALECT === 'postgres' &&
  process.env.DB_TEST_PREFIX === 'logistics_test_discussion';

beforeEach(async () => {
  db = usePostgres ? await createMockDatabase() : await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
  db.collection({
    name: 'logistics_trip_memberships',
    autoGenId: false,
    timestamps: false,
    fields: [
      { name: 'transport_run_id', type: 'bigInt', primaryKey: true },
      { name: 'trip_number', type: 'integer' },
    ],
  });
  db.collection({ name: 'transport_runs', fields: [{ type: 'string', name: 'status' }] });
  db.collection({ name: 'users', fields: [{ type: 'string', name: 'nickname' }] });
  db.collection({ name: 'attachments', fields: [{ type: 'string', name: 'title' }] });
  const comments = db.collection(runComments);
  // plugin-users adds this association when it loads collections with createdBy enabled.
  comments.setField('createdBy', {
    type: 'belongsTo',
    target: 'users',
    foreignKey: 'createdById',
  });
  await db.sync();
});

afterEach(async () => {
  await db.close();
});

function withPermissions(runPermission: object | null, discussionPermission: object | null) {
  return {
    state: { currentUser: { id: '1' } },
    get: vi.fn(),
    can: ({ resource }: { resource: string }) => (resource === 'transport_runs' ? runPermission : discussionPermission),
  } as unknown as RunDiscussionContext;
}

describe('Хранение обсуждения машины', () => {
  it('открывает только связанный файл при текущем доступе к машине и полю вложений', async () => {
    const run = await db.getRepository('transport_runs').create({ values: { status: 'open' } });
    const file = await db.getRepository('attachments').create({ values: { title: 'Акт' } });
    const comments = db.getRepository('transport_run_comments');
    const item = await comments.create({ values: { transport_run_id: run.id, text: 'Текст', attachment: [file.id] } });
    const storage = { getFileStream: vi.fn().mockResolvedValue({ stream: 'bytes' }) };
    const service = new DiscussionSources(db, storage);
    const selection = { kind: 'run' as const, id: String(item.id), ownerId: String(run.id) };
    const ctx = withPermissions({ params: { fields: ['id'] } }, { params: { fields: ['attachment'] } });
    const [found] = await db.sequelize.transaction((tx) => service.files(ctx, [selection], selection, tx));
    expect(found).toMatchObject({ name: 'Акт', fileId: String(file.id), ownerId: String(item.id) });
    expect(await service.read(ctx, selection)).toBeUndefined();
    expect(await service.files(ctx, [selection], { ...selection, ownerId: '999' })).toEqual([]);
    const read = (context = ctx, id = found.fileId, version = found.fingerprint) =>
      service.download(context, selection, id, version);
    expect(await read()).toEqual({ filename: 'Акт', content: 'bytes' });
    expect(await read(ctx, '999')).toBeUndefined();
    expect(await read(ctx, found.fileId, 'stale')).toBeUndefined();
    expect(await read(withPermissions(null, {}))).toBeUndefined();
    expect(await read(withPermissions({}, { params: { blacklist: ['attachment'] } }))).toBeUndefined();
    await comments.update({ filterByTk: item.id, values: { attachment: [] } });
    expect(await read()).toBeUndefined();
    expect(storage.getFileStream).toHaveBeenCalledOnce();
    await comments.destroy({ filterByTk: item.id });
    await db.getRepository('attachments').destroy({ filterByTk: file.id });
    await db.getRepository('transport_runs').destroy({ filterByTk: run.id });
  });

  it('удаляет только комментарий указанной машины и сохраняет само вложение', async () => {
    const discussion = new NocoBaseRunDiscussion(db);
    const run = await db.getRepository('transport_runs').create({ values: { status: 'open' } });
    const file = await db.getRepository('attachments').create({ values: { title: 'Акт' } });
    const item = await db
      .getRepository('transport_run_comments')
      .create({ values: { transport_run_id: run.id, text: 'Текст', attachment: [file.id] } });
    expect(await discussion.remove('999', String(item.id))).toBe(0);
    expect(await discussion.remove(String(run.id), String(item.id))).toBe(1);
    expect(await discussion.remove(String(run.id), String(item.id))).toBe(0);
    expect(await db.getRepository('attachments').count()).toBe(1);
    expect(await discussion.permissions(withPermissions({}, null), String(run.id), 'destroy')).toBeUndefined();
    expect(await discussion.permissions(withPermissions(null, {}), String(run.id), 'destroy')).toBeUndefined();
  });

  it('записывает автора и читает только сообщения одной машины и разрешённые поля', async () => {
    const discussion = new NocoBaseRunDiscussion(db);
    const runs = db.getRepository('transport_runs');
    const first = await runs.create({ values: { status: 'open' } });
    const second = await runs.create({ values: { status: 'closed' } });
    const author = await db.getRepository('users').create({ values: { nickname: 'Автор' } });
    const file = await db.getRepository('attachments').create({ values: { title: 'Документ' } });
    await db.sequelize.transaction(async (transaction) => {
      const session = transaction as unknown as DiscussionAttachmentTransaction;
      await discussion.create(
        { runId: String(first.id), actorId: String(author.id), text: 'В пути', attachmentIds: [String(file.id)] },
        session,
      );
      await discussion.create(
        { runId: String(second.id), actorId: String(author.id), text: 'В другой ТС', attachmentIds: [] },
        session,
      );
    });

    const current = await discussion.list(String(first.id), {}, 50);
    const ids = [String(first.id), String(second.id)];
    expect(await discussion.permissions(withPermissions({}, {}), ids, 'list')).toEqual({});
    expect(
      await discussion.permissions(withPermissions({ params: { filter: { status: 'open' } } }, {}), ids, 'list'),
    ).toBeUndefined();
    const together = await discussion.list(ids, {}, 50);
    expect(together.meta.count).toBe(2);
    expect(new Set(together.data.map((message) => message.runId))).toEqual(new Set(ids));
    expect(current).toMatchObject({
      data: [{ text: 'В пути', createdBy: { nickname: 'Автор' }, attachment: [{ title: 'Документ' }] }],
      meta: { count: 1 },
    });
    const limited = await discussion.list(String(first.id), { params: { fields: ['text'] } }, 50);
    expect(limited.data[0].attachment).toBeUndefined();
    expect(limited.data[0].createdBy).toBeUndefined();
    const files = await discussion.list(
      String(first.id),
      {
        params: { fields: ['text'], appends: ['attachment'], except: ['text'] },
      },
      50,
    );
    expect(files.data[0].text).toBeUndefined();
    expect(files.data[0].attachment).toMatchObject([{ title: 'Документ' }]);
    await db.getRepository('users').destroy({ filterByTk: author.id });
    const afterDismissal = await discussion.list(String(first.id), {}, 50);
    expect(afterDismissal.data).toMatchObject([{ text: 'В пути', attachment: [{ title: 'Документ' }] }]);
    expect(afterDismissal.data[0].createdBy).toBeFalsy();
  });

  it('отказывает без прав на комментарии или доступа к конкретному машине', async () => {
    const discussion = new NocoBaseRunDiscussion(db);
    const run = await db.getRepository('transport_runs').create({ values: { status: 'closed' } });
    const id = String(run.id);
    expect(await discussion.permissions(withPermissions({}, null), id, 'create')).toBeUndefined();
    expect(
      await discussion.permissions(withPermissions({ params: { filter: { status: 'open' } } }, {}), id, 'list'),
    ).toBeUndefined();
    expect(await discussion.permissions(withPermissions({}, {}), id, 'list')).toEqual({});
  });
});

it('сохраняет сообщение процесса при удалении выбранного ТС и проверяет принадлежность при удалении сообщения', async () => {
  const discussion = new NocoBaseRunDiscussion(db);
  const runs = db.getRepository('transport_runs');
  const first = await runs.create({ values: { status: 'open' } });
  const second = await runs.create({ values: { status: 'open' } });
  const foreign = await runs.create({ values: { status: 'other' } });
  const author = await db.getRepository('users').create({ values: { nickname: 'Автор' } });
  for (const [run, number] of [
    [first, 7],
    [second, 7],
    [foreign, 8],
  ] as const) {
    await db
      .getRepository('logistics_trip_memberships')
      .create({ values: { transport_run_id: run.id, trip_number: number } });
  }
  await db.sequelize.transaction(async (transaction) => {
    await discussion.create(
      { runId: String(first.id), actorId: String(author.id), text: 'Для всех ТС', attachmentIds: [] },
      transaction as unknown as DiscussionAttachmentTransaction,
    );
  });
  const result = await discussion.list(String(second.id), {}, 50, true);
  expect(result).toMatchObject({ data: [{ text: 'Для всех ТС', processNumber: 7 }], meta: { count: 1 } });
  expect(await discussion.list(String(first.id), {}, 50, true)).toEqual(result);
  expect((await discussion.list(String(first.id), {}, 50)).data).toEqual([]);
  await runs.destroy({ filterByTk: first.id });
  expect(await discussion.list(String(second.id), {}, 50, true)).toEqual(result);
  expect((await discussion.list(String(foreign.id), {}, 50, true)).data).toEqual([]);
  const id = String(result.data[0].id);
  expect(await discussion.remove(String(foreign.id), id)).toBeFalsy();
  await db.sequelize.transaction((transaction) =>
    discussion.transfer({ transfers: [{ from: 7, to: 8 }], transaction }),
  );
  expect((await discussion.list(String(foreign.id), {}, 50, true)).data).toMatchObject([{ processNumber: 8 }]);
  await db.sequelize.transaction((transaction) =>
    discussion.transfer({ transfers: [{ from: 8, runId: String(foreign.id) }], transaction }),
  );
  expect((await discussion.list(String(foreign.id), {}, 50)).data).toMatchObject([{ text: 'Для всех ТС' }]);
  expect(await discussion.remove(String(foreign.id), id)).toBeTruthy();
});

it('удаляет общее сообщение вместе с последним ТС и восстанавливает его при откате', async () => {
  const discussion = new NocoBaseRunDiscussion(db);
  const runs = db.getRepository('transport_runs');
  const run = await runs.create({ values: { status: 'open' } });
  const messages = db.getRepository('transport_run_comments');
  const message = await messages.create({ values: { process_number: 71, text: 'Общее сообщение' } });
  const other = await messages.create({ values: { process_number: 72, text: 'Другой процесс' } });
  async function remove(transaction: Transaction) {
    await discussion.transfer({ transfers: [{ from: 71, runId: String(run.id) }], transaction });
    await runs.destroy({ filterByTk: run.id, transaction });
    expect(await messages.findOne({ filterByTk: message.id, transaction })).toBeFalsy();
    expect(await messages.findOne({ filterByTk: other.id, transaction })).toBeTruthy();
  }
  await expect(
    db.sequelize.transaction(async (transaction) => {
      await remove(transaction);
      throw new Error('rollback deletion');
    }),
  ).rejects.toThrow('rollback deletion');
  expect(await messages.count({ filter: { process_number: 71 } })).toBe(1);
  await db.sequelize.transaction(remove);
  expect(await messages.findOne({ filterByTk: message.id })).toBeFalsy();
  expect(await messages.count({ filter: { process_number: 72 } })).toBe(1);
  await messages.destroy({ filterByTk: other.id });
});

it.runIf(usePostgres)(
  'обновляет старую таблицу без потери сообщений и запрещает одновременную привязку к ТС и процессу',
  async () => {
    const run = await db.getRepository('transport_runs').create({ values: { status: 'open' } });
    await db.sequelize.query(
      'ALTER TABLE transport_run_comments DROP COLUMN process_number, ALTER COLUMN transport_run_id SET NOT NULL',
    );
    await db.sequelize.query(
      `INSERT INTO transport_run_comments (id,transport_run_id,"createdAt",text) VALUES(20,:runId,NOW(),'Старое')`,
      { replacements: { runId: run.id } },
    );
    const migration = new ProcessDiscussionMigration({ db } as ConstructorParameters<
      typeof ProcessDiscussionMigration
    >[0]);
    await migration.up();
    await migration.up();
    expect((await db.getRepository('transport_run_comments').findOne({ filterByTk: 20 }))?.get('text')).toBe('Старое');
    await expect(db.sequelize.query('UPDATE transport_run_comments SET process_number=12 WHERE id=20')).rejects.toThrow(
      /transport_run_comments_one_owner/,
    );
  },
);
