/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomUUID } from 'node:crypto';
import InAppNotificationChannel from '@nocobase/plugin-notification-in-app-message/src/server/InAppNotificationChannel';
import nativeMessages from '@nocobase/plugin-notification-in-app-message/src/server/collections/messages';
import { createMockDatabase, type Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MentionConflict,
  MentionDenied,
  NotificationUnavailable,
  parseMentions,
} from '../../../application/DiscussionMentions';
import { WriteRunDiscussionComment } from '../../../application/WriteRunDiscussionComment';
import runComments from '../../../collections/transportRunComments';
import requests from '../../../collections/transportRunCommentRequests';
import RequestsMigration from '../../../migrations/20261227020000-discussion-requests';
import { DiscussionSources } from '../DiscussionSources';
import { ProcessDiscussionDestination } from '../ProcessDiscussionDestination';
import { DiscussionMentionDelivery } from '../DiscussionMentionDelivery';
import { NocoBaseRunDiscussion, type RunDiscussionContext } from '../NocoBaseRunDiscussion';
import { NocoBaseDiscussionAttachmentRepository } from '../NocoBaseDiscussionAttachmentRepository';

const requestId = 'c388831f-a97d-4c86-bf6b-9212ff183dc3';
const text = '@ @ @ @ @ @';
const refs = ['user', 'run', 'shipment', 'cargo', 'user', 'user'].map((type, i) => ({
  id: i === 5 ? '2' : '1',
  type,
  offset: i * 2,
}));
const input = { actorId: '3', runId: '1', text, attachmentIds: [], submission: parseMentions(text, refs, requestId) };
let db: Awaited<ReturnType<typeof createMockDatabase>>;
let write: WriteRunDiscussionComment;
let discussion: NocoBaseRunDiscussion;
let delivery: DiscussionMentionDelivery;
let destination: ProcessDiscussionDestination;
let context: RunDiscussionContext;
let denied: string;
const send = vi.fn();
const emit = vi.fn();
let nativeChannel = false;

let schema: string | undefined;
beforeEach(async () => {
  if (
    process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' &&
    process.env.DB_DIALECT === 'postgres' &&
    process.env.DB_TEST_PREFIX === 'logistics_test_discussion'
  ) {
    if (!process.env.DB_DATABASE?.startsWith('logistics_test_')) throw new Error('Нужна отдельная тестовая база.');
    schema = 'discussion_notices_' + randomUUID().replaceAll('-', '');
    db = await createMockDatabase({ schema });
    db.on('afterConnect', async (client: { query(sql: string): Promise<unknown> }) => {
      await client.query('set search_path to ' + schema);
    });
  } else {
    db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
  }
  const fixtures = {
    users: [
      { nickname: 'Анна', username: 'anna' },
      { nickname: 'Анна', username: 'anna2' },
      { nickname: 'Борис', username: 'boris' },
    ],
    attachments: [{ title: 'Документ' }],
    vehicles: [{ registration_number: 'А101ВС' }, { registration_number: 'В777МВ' }],
    transport_runs: [
      { vehicle_id: 1, manager_id: 3, declarant_id: 3, registration_number_input: 'А101ВС' },
      { vehicle_id: 2, manager_id: 2, declarant_id: 2 },
    ],
    transport_run_managers: [{ transport_run_id: 2, user_id: 2 }],
    transport_run_declarants: [{ transport_run_id: 2, user_id: 1 }],
    shipments: [{ shipment_number: 'П-38' }, { shipment_number: 'П-39' }],
    transport_run_shipments: [
      { transport_run_id: 1, shipment_id: 1 },
      { transport_run_id: 2, shipment_id: 2 },
    ],
    logistics_trip_memberships: [
      { transport_run_id: 1, trip_number: 7 },
      { transport_run_id: 2, trip_number: 8 },
    ],
    logistics_process_cards: [
      { trip_number: 7, shipment_id: 1, card_number: 3 },
      { trip_number: 8, shipment_id: 2, card_number: 4 },
    ],
    cargo_orders: [{ shipment_id: 1 }, { shipment_id: 2 }],
  };
  for (const [name, rows] of Object.entries(fixtures)) {
    db.collection({
      name,
      fields: Object.entries(rows[0]).map(([field, value]) => ({
        name: field,
        type: typeof value === 'string' ? 'string' : 'integer',
      })),
    });
  }
  db.collection({
    name: 'notificationChannels',
    fields: [
      { name: 'name', type: 'string', unique: true },
      { name: 'title', type: 'string' },
      { name: 'notificationType', type: 'string' },
      { name: 'options', type: 'json' },
    ],
  });
  db.getCollection('attachments').setField('createdById', { type: 'bigInt' });
  db.getCollection('attachments').setField('meta', { type: 'json' });
  db.collection(nativeMessages);
  db.collection(requests);
  nativeChannel = false;
  emit.mockReset();
  db.collection(runComments).setField('createdBy', { type: 'belongsTo', target: 'users', foreignKey: 'createdById' });
  db.getCollection('transport_run_comments').setField('createdById', {
    type: 'context',
    dataType: 'bigInt',
    dataIndex: 'state.currentUser.id',
    createOnly: true,
  });
  await db.sync();
  for (const [name, rows] of Object.entries(fixtures)) await db.getRepository(name).create({ values: rows });
  send.mockReset().mockResolvedValue({ status: 'success' });
  class Channel {
    send = send;
  }
  const plugin = {
    db,
    app: {
      db,
      emit,
      logger: { warn: vi.fn(), error: vi.fn() },
      pm: {
        get: () => ({
          channelTypes: new Map([['in-app-message', { Channel: nativeChannel ? InAppNotificationChannel : Channel }]]),
        }),
      },
    },
  } as unknown as Plugin;
  denied = '';
  const ctx = {
    state: { currentUser: { id: 1 } },
    get: vi.fn(),
    can: ({ resource }: { resource: string }) =>
      resource === denied ? null : resource === 'cargo_orders' ? { params: { filter: { id: 1 } } } : {},
  } as unknown as RunDiscussionContext;
  discussion = new NocoBaseRunDiscussion(db);
  delivery = new DiscussionMentionDelivery(plugin, ctx, discussion);
  write = new WriteRunDiscussionComment(new NocoBaseDiscussionAttachmentRepository(plugin), discussion);
  destination = new ProcessDiscussionDestination(plugin, discussion, write);
  context = ctx;
});

afterEach(async () => {
  try {
    if (schema) await db.sequelize.query('drop schema if exists ' + schema + ' cascade');
  } finally {
    await db.close();
  }
});

describe('Упоминания в обсуждении процесса', () => {
  it('проверяет тип, ID, позицию и идентификатор повтора, отбрасывает подписи клиента', () => {
    for (const invalid of [
      { type: 'unknown' },
      { id: '0' },
      { offset: 1 },
      { offset: 2 },
      { id: '9223372036854775808' },
    ]) {
      expect(parseMentions(text, [{ ...refs[0], ...invalid }, refs[1]], requestId)).toBeUndefined();
    }
    expect(parseMentions(text, refs, 'bad')).toBeUndefined();
    expect(parseMentions(text, [{ ...refs[0], label: 'Подмена' }], requestId)?.mentions).toEqual([refs[0]]);
  });

  it('различает однофамильцев и одноимённые ключи, проверяет связь, права и номер карточки', async () => {
    const choices = await delivery.directory.search('1', '');
    expect(choices.map((option) => option.label)).toEqual([
      'Анна',
      'Анна',
      'Борис',
      'ТС А101ВС',
      'ДТ №3',
      'Карго КГ-1',
    ]);
    expect(choices[0].detail).not.toEqual(choices[1].detail);
    expect(await delivery.directory.search('1', 'anna2')).toMatchObject([{ id: '2' }]);
    expect(await delivery.directory.search('1', 'П-38')).toMatchObject([{ type: 'shipment' }]);
    for (const type of ['run', 'shipment', 'cargo']) {
      const submission = parseMentions(text, [{ ...refs[0], id: '2', type }], requestId);
      await expect(write.execute({ ...input, submission }, delivery)).rejects.toThrow(MentionDenied);
    }
    denied = 'shipments';
    await expect(write.execute(input, delivery)).rejects.toThrow(MentionDenied);
    expect(send).not.toHaveBeenCalled();
    expect(await db.getRepository('transport_run_comments').count()).toBe(0);
  });

  it('сохраняет нейтральный текст, заново разрешает ссылки после переименования, отзыва прав и отвязки', async () => {
    await write.execute(input, delivery);
    const { data } = await discussion.list('1', {}, 50, true);
    const id = String(data[0].id);
    expect(String(data[0].createdBy?.id)).toBe(input.actorId);
    expect(data[0].text).toBe(text);
    expect(await delivery.directory.open('1', id, 2)).toContain('lcwsruntab/filterbytk/1%3A0');
    expect(await delivery.directory.open('1', id, 4)).toContain('filterbytk/1/sourceid/1');
    expect(await delivery.directory.open('1', id, 6)).toContain('lccargoordersblockcolidvalue/filterbytk/1');
    expect(await delivery.directory.open('2', id, 6)).toBeUndefined();
    await db.getRepository('vehicles').update({ filterByTk: 1, values: { registration_number: 'А999ВС' } });
    denied = 'cargo_orders';
    const [row] = await delivery.directory.present(data, '1');
    expect(row.mentions?.[1].label).toBe('ТС А999ВС');
    expect(row.mentions?.[3]).toEqual({ offset: 6, label: 'Запись недоступна' });
    expect(row).not.toHaveProperty('references');
    expect(await delivery.directory.open('1', id, 6)).toBeUndefined();
    denied = '';
    await db.getRepository('transport_run_shipments').destroy({ filterByTk: 1 });
    expect(await delivery.directory.open('1', id, 4)).toBeUndefined();
    expect(await delivery.directory.open('1', id, 6)).toBeUndefined();
    const hidden = await discussion.list('1', { params: { blacklist: ['text'] } }, 50, true);
    expect(hidden.data[0].references).toBeUndefined();
    expect(hidden.data[0].text).toBeUndefined();
  });

  it('не дублирует уведомления при повторе, проверяет доступ при чтении личного центра', async () => {
    await write.execute(input, delivery);
    await write.execute(input, delivery);
    await expect(write.execute({ ...input, text: text + '!' }, delivery)).rejects.toThrow(MentionConflict);
    await expect(write.execute({ ...input, actorId: '2' }, delivery)).rejects.toThrow(MentionConflict);
    expect(send).toHaveBeenCalledOnce();
    const payload = send.mock.calls[0][0];
    expect(payload.receivers.value).toEqual([1, 2]);
    expect(payload.message).toEqual({
      title: 'Обсуждения',
      content: 'Вас упомянули в обсуждении',
      options: { discussionNotice: requestId },
    });
    const notice = () =>
      db
        .getModel('notificationInAppMessages')
        .build({ channelName: payload.channel.name, userId: 1, options: payload.message.options });
    const visible = notice();
    await delivery.decorateInbox([visible]);
    const [row] = (await discussion.list('1', {}, 50, true)).data;
    expect(visible.get('options').url).toContain('lcwsrundiscussiontab/filterbytk/1%3A0?discussionComment=' + row.id);
    denied = 'shipment_comments';
    const revoked = notice();
    await delivery.decorateInbox([revoked]);
    expect(revoked.get('options')).toEqual({});
    denied = '';
    await write.execute({ ...input, submission: undefined, text: 'Позже' });
    const focused = await discussion.list('1', {}, 1, true, String(row.id));
    expect(focused.data).toHaveLength(2);
    expect((await discussion.list('2', {}, 1, true, String(row.id))).data).toEqual([]);
    await discussion.remove('1', String(row.id));
    const removed = notice();
    await delivery.decorateInbox([removed]);
    expect(removed.get('options')).toEqual({});
    await expect(write.execute(input, delivery)).rejects.toThrow(MentionConflict);
    expect(await db.getRepository('transport_run_comments').count({ filter: { mention_request: requestId } })).toBe(0);
    expect(send).toHaveBeenCalledOnce();
    const marker = await db.getModel('transport_run_comment_requests').findByPk(requestId);
    expect(marker?.toJSON()).toEqual({ request_id: requestId });
  });

  it('восстанавливает ключи из старых комментариев и уведомлений, сохраняя удаление при повторе миграции', async () => {
    nativeChannel = true;
    await write.execute(input, delivery);
    const [original] = (await discussion.list('1', {}, 50, true)).data;
    await discussion.remove('1', String(original.id));
    const live = { ...input, text: 'Текст', submission: { requestId: randomUUID(), mentions: [] } };
    await write.execute(live, delivery);
    const markers = db.getModel('transport_run_comment_requests');
    await markers.drop();
    const migration = new RequestsMigration({
      db,
      sequelize: db.sequelize,
      queryInterface: db.sequelize.getQueryInterface(),
    });
    await migration.up();
    await migration.up();
    expect(await markers.count()).toBe(2);
    await expect(write.execute(input, delivery)).rejects.toThrow(MentionConflict);
    await write.execute(live, delivery);
    const [remaining] = (await discussion.list('1', {}, 50, true)).data;
    await discussion.remove('1', String(remaining.id));
    await expect(write.execute(live, delivery)).rejects.toThrow(MentionConflict);
    expect((await discussion.list('1', {}, 50, true)).data).toEqual([]);
    expect(await db.getRepository('notificationInAppMessages').count()).toBe(2);
  });

  it.runIf(
    process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' &&
      process.env.DB_DIALECT === 'postgres' &&
      process.env.DB_TEST_PREFIX === 'logistics_test_discussion',
  )('не дублирует параллельные отправки и не возвращает сообщение при одновременном удалении', async () => {
    await Promise.all([write.execute(input, delivery), write.execute(input, delivery)]);
    const { data } = await discussion.list('1', {}, 50, true);
    expect(data).toHaveLength(1);
    const [removed, retried] = await Promise.allSettled([
      discussion.remove('1', String(data[0].id)),
      write.execute(input, delivery),
    ]);
    expect(removed.status).toBe('fulfilled');
    if (retried.status === 'rejected') expect(retried.reason).toBeInstanceOf(MentionConflict);
    await expect(write.execute(input, delivery)).rejects.toThrow(MentionConflict);
    expect((await discussion.list('1', {}, 50, true)).data).toEqual([]);
    expect(send).toHaveBeenCalledOnce();
  });

  it('штатный канал NocoBase создаёт по одному уведомлению и событию на адресата в тестовой БД', async () => {
    nativeChannel = true;
    await write.execute(input, delivery);
    await write.execute(input, delivery);
    await new Promise((resolve) => setImmediate(resolve));
    const messages = await db.getRepository('notificationInAppMessages').find({ sort: ['userId'] });
    expect(messages.map((row: { get(name: string): unknown }) => String(row.get('userId')))).toEqual(['1', '2']);
    expect(messages[0].get('content')).toBe('Вас упомянули в обсуждении');
    expect(messages[0].get('options')).toEqual({ discussionNotice: requestId });
    expect(emit).toHaveBeenCalledTimes(2);
    await delivery.decorateInbox(messages);
    expect(messages[0].get('options').url).toContain('discussionComment=');
    expect(messages[1].get('options')).toEqual({ discussionNotice: requestId });
  });

  it('доставляет обычное сообщение только ответственным всего процесса и отдаёт только свою непрочитанную запись', async () => {
    nativeChannel = true;
    const message = { ...input, text: 'Текст процесса', submission: { requestId, mentions: [] } };
    await write.execute({ ...message, text: 'История', submission: undefined });
    await write.execute({ ...message, submission: { requestId: randomUUID(), mentions: [] } }, delivery);
    expect(await db.getRepository('notificationInAppMessages').count()).toBe(0);
    await db
      .getRepository('logistics_trip_memberships')
      .update({ filter: { transport_run_id: 2 }, values: { trip_number: 7 } });
    await db
      .getRepository('users')
      .create({ values: [{ nickname: 'Вера' }, { nickname: 'Глеб' }, { nickname: 'Другой' }] });
    await db.getRepository('transport_runs').update({ filterByTk: 1, values: { manager_id: 1, declarant_id: 2 } });
    await db.getRepository('transport_run_managers').create({ values: { transport_run_id: 2, user_id: 4 } });
    await db.getRepository('transport_run_declarants').create({ values: { transport_run_id: 2, user_id: 5 } });
    await write.execute(message, delivery);
    await write.execute(message, delivery);
    const inbox = db.getRepository('notificationInAppMessages');
    const messages = await inbox.find({ sort: ['userId'] });
    expect(messages.map((row: { get(name: string): unknown }) => String(row.get('userId')))).toEqual([
      '1',
      '2',
      '4',
      '5',
    ]);
    const first = messages[0];
    expect(first.get('status')).toBe('unread');
    expect(first.get('content')).toBe('Новое сообщение в обсуждении процесса');
    expect(first.get('options')).toEqual({ discussionNotice: requestId });
    const rows = (await discussion.list('1', {}, 50, true)).data;
    const id = String(rows[0].id);
    expect(await delivery.unread(rows.map((row) => String(row.id)))).toEqual(new Map([[id, first.get('id')]]));
    await delivery.decorateInbox(messages);
    expect(first.get('content')).toContain('№7');
    expect(first.get('options').url).toContain('discussionComment=' + id);
    denied = 'transport_runs';
    const hidden = await inbox.findOne({ filter: { userId: 1 } });
    await delivery.decorateInbox([hidden]);
    expect(hidden.get('options')).toEqual({});
    expect(hidden.get('content')).not.toContain('№7');
    await inbox.update({ filterByTk: first.get('id'), values: { status: 'read' } });
    expect((await delivery.unread([id])).size).toBe(0);
  });

  it('разрешает переход к сообщению без текста только с правом читать вложения', async () => {
    nativeChannel = true;
    await db
      .getRepository('attachments')
      .update({ filterByTk: 1, values: { createdById: 3, meta: { attachmentPurpose: 'process-discussion' } } });
    const message = { ...input, runId: '2', text: '', attachmentIds: ['1'], submission: { requestId, mentions: [] } };
    await write.execute(message, delivery);
    await write.execute(message, delivery);
    const inbox = db.getRepository('notificationInAppMessages');
    const read = async (field: string) => {
      vi.spyOn(discussion, 'permissions').mockResolvedValueOnce({ params: { fields: [field] } });
      const notice = await inbox.findOne({ filter: { userId: 1 } });
      await delivery.decorateInbox([notice]);
      return notice.get('options');
    };
    expect(await read('text')).toEqual({});
    expect((await read('attachment')).url).toContain('discussionComment=');
    expect(await inbox.count({ filter: { userId: 1 } })).toBe(1);
  });

  it('не дублирует упоминание назначенного сотрудника, исключает автора и учитывает одиночное ТС', async () => {
    await db.getRepository('logistics_trip_memberships').destroy({ filter: { transport_run_id: 2 } });
    await db.getRepository('transport_run_managers').create({ values: { transport_run_id: 2, user_id: 3 } });
    await write.execute(
      {
        ...input,
        runId: '2',
        text: '@ @',
        submission: parseMentions('@ @', [refs[0], { ...refs[0], id: '3', offset: 2 }], requestId),
      },
      delivery,
    );
    expect(send.mock.calls.map(([{ channel, receivers }]) => [channel.name, receivers.value])).toEqual([
      ['log_company_discussion_mentions', [1]],
      ['log_company_process_messages', [2]],
    ]);
  });

  it('пересылает текст в общую ленту ровно один раз с уведомлением, без разбора @ и раскрытия чата', async () => {
    nativeChannel = true;
    const target = { runId: '1', processNumber: 7 };
    await db
      .getRepository('logistics_trip_memberships')
      .update({ filter: { transport_run_id: 2 }, values: { trip_number: 7 } });
    expect(await destination.options(context)).toEqual([target]);
    expect(await destination.options(context, 8)).toEqual([]);
    const texts = ['Текст @Анна', 'Ответ'];
    const send = (version = 'a') =>
      db.sequelize.transaction((tx) =>
        destination.publish(
          context,
          target,
          texts.map((text) => ({ text, forwardedFrom: 'Елена' })),
          'c'.repeat(32),
          version.repeat(64),
          tx,
        ),
      );
    expect(await send()).toBe('ok');
    expect(await send()).toBe('ok');
    expect(await send('b')).toBe('conflict');
    const { data } = await discussion.list('2', {}, 50, true);
    expect(data.map((row) => row.text)).toEqual([...texts].reverse());
    for (const row of data) {
      expect(row).toMatchObject({ fromChat: true, forwardedFrom: 'Елена', processNumber: 7, references: [] });
      expect(String(row.createdBy?.id)).toBe('1');
      expect(row).not.toHaveProperty('chatForwardVersion');
    }
    const inbox = db.getRepository('notificationInAppMessages');
    expect(await inbox.count({ filter: { channelName: 'log_company_process_messages' } })).toBe(4);
    expect(await inbox.count({ filter: { userId: 1 } })).toBe(0);
    denied = 'shipment_comments';
    expect(await destination.options(context)).toEqual([]);
    expect(await send()).toBe('denied');
  });

  it('проверяет поле вложений, создаёт одну копию при повторе и выдаёт ссылки только с правами', async () => {
    nativeChannel = true;
    const target = { runId: '1', processNumber: 7 };
    const copy = vi.fn(async () => '1');
    const file = { id: '99', fileName: 'Документ.pdf', size: 5 };
    const link = { kind: 'document' as const, ownerId: '90', fileId: '90', fingerprint: 'c'.repeat(64) };
    const messages = [
      { text: '', forwardedFrom: 'Елена', files: [file] },
      { text: '', links: [link] },
    ];
    const publish = () =>
      db.sequelize.transaction((tx) =>
        destination.publish(context, target, messages, 'b'.repeat(32), 'c'.repeat(64), tx, copy),
      );
    const original = context.can;
    context.can = ({ resource, action }) =>
      resource === 'shipment_comments' && action === 'create' ? { params: { blacklist: ['attachment'] } } : {};
    expect(await destination.options(context, 7, 'files')).toEqual([]);
    expect(await publish()).toBe('denied');
    expect(copy).not.toHaveBeenCalled();
    context.can = original;
    await db
      .getRepository('attachments')
      .update({ filterByTk: 1, values: { createdById: 1, meta: { attachmentPurpose: 'process-discussion' } } });
    expect(await publish()).toBe('ok');
    expect(await publish()).toBe('ok');
    expect(copy.mock.calls).toEqual([[file]]);
    const { data } = await discussion.list('1', {}, 50, true);
    expect(data).toHaveLength(2);
    expect(data.find((row) => row.forwardedFrom === 'Елена')?.attachment?.[0].title).toBe('Документ');
    const linked = data.find((row) => row.links?.length);
    expect(linked?.links).toEqual([{}]);
    expect(JSON.stringify(data)).not.toContain(link.fingerprint);
    const sources = new DiscussionSources(db);
    const id = String(linked?.id);
    expect(await sources.links(context, [id])).toEqual([{ ...link, position: 0, messageId: id }]);
    context.can = ({ resource }) =>
      resource === 'shipment_comments' ? { params: { blacklist: ['attachment', 'createdBy'] } } : {};
    expect(await sources.links(context, [id])).toEqual([]);
    const hidden = await discussion.list('1', { params: { blacklist: ['attachment', 'createdBy'] } }, 50, true);
    expect(hidden.data.some((row) => row.attachment || row.links || row.forwardedFrom)).toBe(false);
    context.can = original;
    const copied = data.find((row) => row.attachment?.length);
    await discussion.remove('1', String(copied?.id));
    expect(await publish()).toBe('conflict');
    expect(copy).toHaveBeenCalledOnce();
    expect((await discussion.list('1', {}, 50, true)).data).toHaveLength(1);
  });

  it('запрещает пересылку после смены процесса и при ограничении поля текста', async () => {
    const send = () =>
      db.sequelize.transaction((tx) =>
        destination.publish(
          context,
          { runId: '1', processNumber: 8 },
          [{ text: 'Текст' }],
          'c'.repeat(32),
          'a'.repeat(64),
          tx,
        ),
      );
    expect(await send()).toBe('changed');
    const original = context.can;
    context.can = ({ resource, action }) =>
      resource === 'shipment_comments' && action === 'create' ? { params: { blacklist: ['text'] } } : {};
    expect(await destination.options(context, 7)).toEqual([]);
    expect(await send()).toBe('denied');
    context.can = original;
    denied = 'transport_runs';
    expect(await destination.options(context)).toEqual([]);
    expect(await db.getRepository('transport_run_comments').count()).toBe(0);
  });

  it('откатывает запись при отказе канала и не рассылает при ошибке создания', async () => {
    send.mockResolvedValueOnce({ status: 'failed' });
    await expect(write.execute(input, delivery)).rejects.toThrow(NotificationUnavailable);
    expect(await db.getRepository('transport_run_comments').count()).toBe(0);
    const transaction = send.mock.calls[0][0].transaction as Transaction;
    expect(transaction).toBeTruthy();
    vi.spyOn(discussion, 'create').mockRejectedValueOnce(new Error('Ошибка сохранения'));
    await expect(write.execute(input, delivery)).rejects.toThrow('Ошибка сохранения');
    expect(send).toHaveBeenCalledOnce();
    expect(await db.getModel('transport_run_comment_requests').count()).toBe(0);
    await write.execute(input, delivery);
    expect(await db.getModel('transport_run_comment_requests').count()).toBe(1);
  });
});
