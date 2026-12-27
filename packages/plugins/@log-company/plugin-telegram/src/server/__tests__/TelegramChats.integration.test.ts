/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, type Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatAccessService } from '../../../../plugin-chats/src/server/application/ChatAccessService';
import { GetChatMessages } from '../../../../plugin-chats/src/server/application/GetChatMessages';
import { SendChatMessage } from '../../../../plugin-chats/src/server/application/SendChatMessage';
import { UploadChatAttachments } from '../../../../plugin-chats/src/server/application/UploadChatAttachments';
import { DownloadChatAttachment } from '../../../../plugin-chats/src/server/application/DownloadChatAttachment';
import { NocoBaseChatAttachmentRepository } from '../../../../plugin-chats/src/server/infrastructure/persistence/nocobase/NocoBaseChatAttachmentRepository';
import { NodeFileTypeDetector } from '../../../../plugin-chats/src/server/infrastructure/files/NodeFileTypeDetector';
import type { ChatStorage } from '../../../../plugin-chats/src/server/application/ports/ChatStorage';
import chats from '../../../../plugin-chats/src/server/collections/chats';
import members from '../../../../plugin-chats/src/server/collections/chatMembers';
import messages from '../../../../plugin-chats/src/server/collections/chatMessages';
import attachments from '../../../../plugin-chats/src/server/collections/chatMessageAttachments';
import { NocoBaseTransactionManager } from '../../../../plugin-chats/src/server/infrastructure/nocobase/NocoBaseTransactionManager';
import { NocoBaseUserDirectory } from '../../../../plugin-chats/src/server/infrastructure/nocobase/NocoBaseUserDirectory';
import { NocoBaseChatMemberRepository } from '../../../../plugin-chats/src/server/infrastructure/persistence/nocobase/NocoBaseChatMemberRepository';
import { NocoBaseChatMessageRepository } from '../../../../plugin-chats/src/server/infrastructure/persistence/nocobase/NocoBaseChatMessageRepository';
import { NocoBaseChatRepository } from '../../../../plugin-chats/src/server/infrastructure/persistence/nocobase/NocoBaseChatRepository';
import links from '../collections/telegramLinks';
import deliveries from '../collections/telegramChatDeliveries';
import replies from '../collections/telegramChatReplies';
import { ForwardNotifications } from '../application/ForwardNotifications';
import { CHAT_PART_LENGTH } from '../domain/TelegramChat';
import { CHAT_DELIVERIES, CHAT_REPLIES, NocoBaseChatQueue } from '../infrastructure/NocoBaseChatQueue';
import { NocoBaseChatReplies } from '../infrastructure/NocoBaseChatReplies';
import { NocoBaseChatFiles } from '../infrastructure/NocoBaseChatFiles';
import { DiscussionForwards } from '../../../../plugin-chats/src/server/application/DiscussionForwards';
import { NocoBaseSourceRepository } from '../../../../plugin-chats/src/server/infrastructure/persistence/nocobase/NocoBaseSourceRepository';
import DiscussionSourcesMigration from '../../../../plugin-chats/src/server/migrations/20261225020000-discussion-sources';
import LinksMigration from '../../../../plugin-chats/src/server/migrations/20261225030000-message-links';
import MediaMigration from '../migrations/20261222020000-chat-attachments';
import { NocoBaseLinkRepository, LINK_COLLECTION } from '../infrastructure/NocoBaseLinkRepository';
import Migration from '../migrations/20261222010000-forward-chats';
import { TelegramLinks } from '../application/TelegramLinks';
import { linkCodes } from '../infrastructure/LinkCodes';
import { defineRoles } from './telegramRoles';

const run = process.env.TELEGRAM_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';
const input = { telegramId: '502', replyTo: 700, messageId: 701, text: 'Принято' };
const chatId = '101';
const bot = { id: 5098765432, username: 'glg_crm_test_bot' };

describe.runIf(run)('Telegram and CRM chat transactions', () => {
  let db: Database;
  let activeBotId: number | undefined;
  const botId = () => activeBotId;
  let queue: NocoBaseChatQueue;
  let send: SendChatMessage;
  let forwards: DiscussionForwards;
  let history: GetChatMessages;
  let receiver: NocoBaseChatReplies;
  let files: NocoBaseChatFiles;
  const objects = new Map<string, Buffer>();
  const storage: ChatStorage = {
    async storeTemporary({ key, filePath }) {
      objects.set(key, await readFile(filePath));
    },
    async promote(from, to) {
      const data = objects.get(from);
      if (!data) throw Error('Missing staged object');
      objects.set(to, data);
    },
    async open(key) {
      return Readable.from([objects.get(key)]);
    },
    async delete(key) {
      return objects.delete(key);
    },
  };
  const committed = vi.fn();
  const post = (text = 'Сообщение', actorId = '1') => send.execute({ chatId, actorId, text, replyToMessageId: null });
  async function change(table: string, id: string, values: Record<string, unknown>) {
    const row = await db.getModel(table).findByPk(id);
    if (!row) throw Error('Missing fixture');
    await row.update(values);
  }

  beforeAll(async () => {
    if (
      !process.env.DB_DATABASE?.startsWith('telegram_test') ||
      !process.env.DB_TEST_PREFIX?.startsWith('telegram_test')
    ) {
      throw new Error('Tests require a separate telegram_test database');
    }
    db = await createMockDatabase();
    await db.clean({ drop: true });
    db.collection({
      name: 'users',
      autoGenId: false,
      fields: [
        { name: 'id', type: 'bigInt', primaryKey: true },
        { name: 'nickname', type: 'string' },
        { name: 'username', type: 'string' },
      ],
    });
    defineRoles(db, true);
    for (const collection of [links, deliveries, replies, chats, members, messages, attachments])
      db.collection(collection);
    await db.sync();
    await db.getModel('roles').create({ name: 'member' });
    await db.getModel('departments').create({ id: 21 });
    await db.getModel('departmentsUsers').create({ userId: 2, departmentId: 21 });
    await db.getModel('users').bulkCreate([
      { id: 1, nickname: 'Анна' },
      { id: 2, nickname: 'Борис' },
      { id: 3, nickname: 'Иван' },
    ]);
    await db.getModel(LINK_COLLECTION).create({ userId: 2, telegramId: 502, notificationsSince: new Date(0) });
    const migration = new Migration({ db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() });
    const accounts = db.getCollection(LINK_COLLECTION);
    await db.sequelize
      .getQueryInterface()
      .removeColumn(accounts.model.getTableName(), accounts.getField('chatsSince').columnName());
    await migration.up();
    const since = (await accounts.model.findByPk(2))?.get('chatsSince');
    expect(since).toBeInstanceOf(Date);
    await migration.up();
    await db.sync();
    const table = db.getCollection(CHAT_DELIVERIES).model.getTableName();
    await db.sequelize.getQueryInterface().removeColumn(table, 'attachment_id');
    await new DiscussionSourcesMigration({
      db,
      sequelize: db.sequelize,
      queryInterface: db.sequelize.getQueryInterface(),
    }).up();
    await new LinksMigration({ db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() }).up();
    const mediaMigration = new MediaMigration({
      db,
      sequelize: db.sequelize,
      queryInterface: db.sequelize.getQueryInterface(),
    });
    await mediaMigration.up();
    await mediaMigration.up();
    expect((await accounts.model.findByPk(2))?.get('chatsSince')).toEqual(since);
    const app = new EventEmitter();
    app.on('log-company:chatMessageCreated', committed);
    const plugin = { db, app } as unknown as Plugin;
    const chatStore = new NocoBaseChatRepository(plugin);
    let next = 10000;
    send = new SendChatMessage(
      new ChatAccessService(chatStore, new NocoBaseChatMemberRepository(plugin)),
      chatStore,
      new NocoBaseChatMessageRepository(plugin),
      new NocoBaseUserDirectory(plugin),
      new NocoBaseTransactionManager(plugin),
      { now: () => new Date() },
      { generate: () => String(++next) },
    );
    queue = new NocoBaseChatQueue(db, botId);
    const access = new ChatAccessService(chatStore, new NocoBaseChatMemberRepository(plugin));
    forwards = new DiscussionForwards(access, send, new NocoBaseSourceRepository(plugin));
    const messageStore = new NocoBaseChatMessageRepository(plugin);
    const attachmentStore = new NocoBaseChatAttachmentRepository(plugin);
    history = new GetChatMessages(access, messageStore, attachmentStore);
    const logger = { warn: vi.fn(), error: vi.fn() };
    const upload = new UploadChatAttachments(
      access,
      chatStore,
      messageStore,
      attachmentStore,
      new NocoBaseUserDirectory(plugin),
      storage,
      logger,
      new NocoBaseTransactionManager(plugin),
      { now: () => new Date() },
      { generate: () => String(++next) },
    );
    const download = new DownloadChatAttachment(access, attachmentStore, messageStore, storage, logger);
    files = new NocoBaseChatFiles(db, () => ({ upload, download, types: new NodeFileTypeDetector() }), botId);
    receiver = new NocoBaseChatReplies(db, () => send, botId, files);
  });

  beforeEach(async () => {
    activeBotId = bot.id;
    committed.mockClear();
    objects.clear();
    for (const table of [LINK_COLLECTION, 'chat_message_attachments', 'chat_messages', 'chat_members', 'chats']) {
      await db.getModel(table).destroy({ where: {} });
    }
    await db.getModel('rolesUsers').destroy({ where: {} });
    await db.getModel('departmentsRoles').destroy({ where: {} });
    await db.getModel('rolesUsers').bulkCreate([2, 3].map((userId) => ({ userId, roleName: 'member' })));
    const now = new Date(Date.now() - 1000);
    await db.getModel(LINK_COLLECTION).create({ userId: 2, botId: bot.id, telegramId: 502, chatsSince: now });
    await db.getModel('chats').create({ id: chatId, type: 'group', title: 'Проект', created_at: now, updated_at: now });
    await db.getModel('chat_members').bulkCreate(
      [1, 2].map((user) => ({
        id: 10 + user,
        chat_id: chatId,
        user_id: user,
        member_name: 'Участник',
        role: 'member',
        joined_at: now,
      })),
    );
  });
  afterAll(async () => {
    if (db) await db.close();
  });

  async function deliver() {
    const message = await post();
    await queue.collect([message.id]);
    const delivery = await queue.claim();
    if (!delivery) throw Error('Missing delivery');
    await queue.finish(delivery, null, input.replyTo);
    return message;
  }

  async function latestInCrm() {
    const page = await history.execute({ chatId, actorId: '1', cursor: null, beforeId: null, limit: 1 });
    return page.items[0];
  }

  it('delivers discussion text, retries and ordinary quotes without source identifiers or attachments', async () => {
    const values = {
      actorId: '1',
      chatId,
      requestId: '1'.repeat(32),
      version: 'a'.repeat(64),
      source: { kind: 'run' as const, id: '7231234' },
      text: 'Проверьте документы',
      files: [{ kind: 'run' as const, ownerId: '7231234', fileId: '8881234', fingerprint: 'f'.repeat(64) }],
    };
    const write = () => db.sequelize.transaction((tx) => forwards.write(values, tx));
    expect(await Promise.all([write(), write()])).toEqual(['ok', 'ok']);
    expect(committed).toHaveBeenCalledOnce();
    expect(await db.sequelize.transaction((tx) => forwards.write({ ...values, version: 'b'.repeat(64) }, tx))).toBe(
      'conflict',
    );
    const original = await latestInCrm();
    expect(original).toMatchObject({ text: values.text, discussion: {}, attachments: [], forwardedFrom: null });
    expect(JSON.stringify(original)).not.toContain('7231234');
    expect(await forwards.list('2', chatId, [original.id])).toEqual([{ messageId: original.id, ...values.source }]);
    expect(await forwards.list('3', chatId, [original.id])).toEqual([]);
    await queue.collect([original.id]);
    const delivery = await queue.claim();
    if (!delivery) throw Error('Missing forwarded delivery');
    expect(delivery.content).toBe(values.text);
    expect(JSON.stringify(delivery)).not.toContain('7231234');
    await queue.finish(delivery, new Date(0));
    const retry = await queue.claim();
    if (!retry) throw Error('Missing retry');
    expect(retry.content).toBe(values.text);
    await queue.finish(retry, null);
    await send.execute({ chatId, actorId: '1', text: 'Готово', replyToMessageId: original.id });
    await queue.collect();
    const reply = await queue.claim();
    expect(reply).toMatchObject({ content: 'Готово', chat: { reply: { text: values.text } } });
    expect(JSON.stringify(reply)).not.toContain('7231234');
    await change('chat_messages', original.id, { deleted_at: new Date() });
    expect(await forwards.list('2', chatId, [original.id])).toEqual([]);
    await change('chat_members', '11', { left_at: new Date() });
    expect(await write()).toBe('denied');
  });

  it('delivers only a neutral placeholder for a link without text', async () => {
    const ref = { kind: 'document' as const, ownerId: '7393312', fileId: '7393312', fingerprint: 'e'.repeat(64) };
    expect(
      await db.sequelize.transaction((tx) =>
        forwards.write(
          {
            actorId: '1',
            chatId,
            requestId: 'd'.repeat(32),
            version: 'c'.repeat(64),
            source: { kind: 'file', id: ref.fileId },
            files: [ref],
            text: 'Ссылка на файл',
          },
          tx,
        ),
      ),
    ).toBe('ok');
    const original = await latestInCrm();
    expect(original.links).toEqual([{}]);
    expect(original.discussion).toBeFalsy();
    expect(await forwards.list('2', chatId, [original.id])).toEqual([]);
    await queue.collect([original.id]);
    const delivery = await queue.claim();
    expect(delivery?.content).toBe('Ссылка на файл');
    expect(JSON.stringify(delivery)).not.toContain(ref.fileId);
    expect(JSON.stringify(delivery)).not.toContain(ref.fingerprint);
  });

  it('rolls back the source, last message, and event together', async () => {
    await expect(
      db.sequelize.transaction(async (tx) => {
        await forwards.write(
          {
            actorId: '1',
            chatId,
            requestId: '2'.repeat(32),
            version: 'a'.repeat(64),
            source: { kind: 'shipment', id: '17' },
            text: 'Отмена',
          },
          tx,
        );
        expect(committed).not.toHaveBeenCalled();
        throw new Error('Cancel');
      }),
    ).rejects.toThrow('Cancel');
    expect(await db.getModel('chat_messages').count()).toBe(0);
    expect((await db.getModel('chats').findByPk(chatId))?.get('last_message_at')).toBeNull();
    expect(committed).not.toHaveBeenCalled();
  });

  it('quotes the recipient’s own CRM message and keeps the next Telegram reply linked to the answer', async () => {
    await change('chats', chatId, { type: 'direct', title: null });
    const source = await post('Когда доставка?', '2');
    const answer = await send.execute({ chatId, actorId: '1', text: 'Завтра', replyToMessageId: source.id });
    await queue.collect();
    const sender = {
      sendNotification: vi.fn().mockResolvedValue({ status: 'sent', telegramMessageId: input.replyTo }),
    };
    await new ForwardNotifications(queue, sender, vi.fn()).execute();
    expect(sender.sendNotification).toHaveBeenCalledWith(
      '502',
      expect.objectContaining({ text: '💬 Чат CRM · Анна\nВы\nКогда доставка?\n\nОтвет\nЗавтра' }),
    );
    expect(await receiver.reply(input)).toBe('sent');
    expect(await latestInCrm()).toMatchObject({
      replyToMessageId: answer.id,
      reply: { authorId: '1', authorName: 'Анна', text: 'Завтра', deleted: false },
      text: input.text,
    });
  });

  it('shows the original attachment name but drops the quote content if deleted before retry', async () => {
    const source = await post('Старое', '2');
    await change('chat_messages', source.id, { message_type: 'file', text: null });
    await db.getModel('chat_message_attachments').create({
      id: 95,
      message_id: source.id,
      file_name: 'Заказ.txt',
      mime_type: 'text/plain',
      storage_key: 'private-data',
      size: 3,
      created_at: new Date(),
    });
    const answer = await send.execute({ chatId, actorId: '1', text: 'Проверила', replyToMessageId: source.id });
    await queue.collect([answer.id]);
    const first = await queue.claim();
    if (!first) throw Error('Missing reply');
    expect(first.chat?.reply).toEqual({ author: 'Борис', own: true, text: null, fileName: 'Заказ.txt' });
    await queue.finish(first, new Date(0));
    await change('chat_messages', source.id, { deleted_at: new Date() });
    const sender = {
      sendNotification: vi.fn().mockResolvedValue({ status: 'sent', telegramMessageId: input.replyTo }),
    };
    await new ForwardNotifications(queue, sender, vi.fn()).execute();
    expect(sender.sendNotification).toHaveBeenCalledWith(
      '502',
      expect.objectContaining({
        text: '👥 Группа CRM · Проект\nАнна\n\nИсходное сообщение недоступно\n\nОтвет\nПроверила',
      }),
    );
  });

  it('does not expose another chat or history from before linking or joining through a quote', async () => {
    const now = new Date();
    await db
      .getModel('chats')
      .create({ id: 102, type: 'group', title: 'Другая группа', created_at: now, updated_at: now });
    for (const changes of [{ chat_id: 102 }, { created_at: new Date(0) }, { message_type: 'system' }]) {
      const source = await post('Скрытый текст', '2');
      const answer = await send.execute({ chatId, actorId: '1', text: 'Ответ', replyToMessageId: source.id });
      await change('chat_messages', source.id, changes);
      await queue.collect([answer.id]);
      const part = await queue.claim();
      if (!part) throw Error('Missing reply');
      expect(part.chat?.reply).toEqual({ author: null, own: false, text: null, fileName: null });
      await queue.finish(part, null);
    }
  });

  it('stores one referenced file reply, verifies contents, and rechecks access during a slow download', async () => {
    const original = await deliver();
    const download = vi.fn().mockResolvedValue(Buffer.from('Документ'));
    const file = { name: 'Документ.txt', mimeType: 'text/plain', download };
    expect(await receiver.reply({ ...input, file, telegramId: '555' })).toBe('unavailable');
    expect(download).not.toHaveBeenCalled();
    expect(await receiver.reply({ ...input, file: { ...file, name: 'wrong.pdf', mimeType: 'application/pdf' } })).toBe(
      'invalidFile',
    );
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(0);
    expect(await receiver.reply({ ...input, file })).toBe('sent');
    expect(await receiver.reply({ ...input, file })).toBe('duplicate');
    expect(download).toHaveBeenCalledTimes(2);
    const row = await db.getModel('chat_messages').findOne({ where: { reply_to_message_id: original.id } });
    expect(row?.get('message_type')).toBe('file');
    expect(row?.get('text')).toBe(input.text);
    expect(await latestInCrm()).toMatchObject({
      messageType: 'file',
      replyToMessageId: original.id,
      reply: { authorName: 'Анна', text: original.text, deleted: false },
    });
    expect(objects.size).toBe(1);
    const delayed = {
      ...file,
      download: async () => {
        await change('chat_members', '12', { left_at: new Date() });
        return Buffer.from('second');
      },
    };
    expect(await receiver.reply({ ...input, file: delayed, messageId: 706 })).toBe('unavailable');
    expect(objects.size).toBe(1);
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(1);
  });

  it('delivers each attachment independently, keeps its own reply mapping and resends only the failed part', async () => {
    const original = await post('Вложения');
    await change('chat_messages', original.id, { message_type: 'file' });
    for (const id of [90, 91]) {
      objects.set('data' + id, Buffer.from('abc'));
      await db.getModel('chat_message_attachments').create({
        id,
        message_id: original.id,
        file_name: 'пример.txt',
        mime_type: 'text/plain',
        storage_key: 'data' + id,
        size: 3,
        created_at: new Date(),
      });
    }
    await queue.collect([original.id]);
    const first = await queue.claim();
    if (!first) throw Error('Missing file');
    expect(first.chat?.attachmentId).toBe('90');
    expect(first.content).toBe('Вложения');
    const ref = { id: '90', messageId: original.id, userId: '2', memberId: '12' };
    expect((await files.open(ref, '502'))?.bytes).toEqual(Buffer.from('abc'));
    expect(await files.open(ref, '999')).toBeNull();
    activeBotId = bot.id + 1;
    expect(await files.open(ref, '502')).toBeNull();
    activeBotId = bot.id;
    await db.getModel('rolesUsers').destroy({ where: { userId: 2 } });
    expect(await files.open(ref, '502')).toBeNull();
    await db.getModel('rolesUsers').create({ userId: 2, roleName: 'member' });
    await expect(files.open({ ...ref, messageId: '9' }, '502')).rejects.toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' });
    await queue.finish(first, null, 700);
    const second = await queue.claim();
    if (!second) throw Error('Missing second file');
    expect(second.content).toBe('');
    expect(second.chat?.attachmentId).toBe('91');
    await queue.finish(second, new Date(0));
    await queue.collect();
    const again = await queue.claim();
    if (!again) throw Error('Missing retry');
    expect(again.chat?.attachmentId).toBe('91');
    await queue.finish(again, null, 709);
    expect(await receiver.reply({ ...input, replyTo: 709 })).toBe('sent');
    expect(await queue.claim()).toBeNull();
  });

  it('sends a group message once and atomically posts a threaded answer as its recipient without echo', async () => {
    const source = await post('Проверить?');
    expect(committed).toHaveBeenCalledWith(source.id);
    await Promise.all([queue.collect(), queue.collect([source.id])]);
    const sender = { sendNotification: vi.fn().mockResolvedValue({ status: 'sent', telegramMessageId: 700 }) };
    const forward = new ForwardNotifications(queue, sender, vi.fn());
    await Promise.all([forward.execute(), forward.execute()]);
    expect(sender.sendNotification).toHaveBeenCalledOnce();
    expect(sender.sendNotification).toHaveBeenCalledWith(
      '502',
      expect.objectContaining({ text: '👥 Группа CRM · Проект\nАнна\n\nПроверить?' }),
    );
    expect(await receiver.reply({ ...input, telegramId: '503' })).toBe('unavailable');
    expect(await receiver.reply({ ...input, replyTo: 1234 })).toBe('unavailable');
    const results = await Promise.all([receiver.reply(input), receiver.reply(input)]);
    expect(results.sort()).toEqual(['duplicate', 'sent']);
    const answer = await db.getModel('chat_messages').findOne({ where: { reply_to_message_id: source.id } });
    expect(String(answer?.get('author_id'))).toBe('2');
    expect(answer?.get('author_name')).toBe('Борис');
    expect(answer?.get('text')).toBe('Принято');
    expect(String(answer?.get('chat_id'))).toBe(chatId);
    expect(await db.getModel('chat_messages').count()).toBe(2);
    expect(committed).toHaveBeenCalledTimes(2);
    expect((await db.getModel('chat_members').findByPk(12))?.get('last_read_at')).toBeNull();
    await queue.collect();
    expect(await queue.claim()).toBeNull();
  });

  it('splits a long direct message without losing characters and accepts replies to the second part', async () => {
    await change('chats', chatId, { type: 'direct', title: null });
    const content = 'а'.repeat(CHAT_PART_LENGTH - 1) + '📷хвост';
    const message = await post(content);
    await queue.collect([message.id]);
    const first = await queue.claim();
    if (!first) throw Error('Missing first part');
    expect(first.chat).toMatchObject({ part: 0, parts: 2, isGroup: false });
    expect(await queue.claim()).toBeNull();
    await queue.finish(first, null, 699);
    const second = await queue.claim();
    if (!second) throw Error('Missing second part');
    expect(first.content + second.content).toBe(content);
    await queue.finish(second, null, 700);
    expect(await receiver.reply(input)).toBe('sent');
    await change('chat_members', '11', { left_at: new Date() });
    expect(await receiver.reply({ ...input, messageId: 702 })).toBe('unavailable');
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(1);
  });

  it('shows a file caption to each active recipient and scopes identical Telegram IDs by account', async () => {
    const now = new Date(Date.now() - 500);
    await db.getModel(LINK_COLLECTION).create({ userId: 3, botId: bot.id, telegramId: 503, chatsSince: now });
    await db.getModel('chat_members').create({
      id: 13,
      user_id: 3,
      chat_id: chatId,
      member_name: 'Иван',
      role: 'member',
      joined_at: now,
    });
    const original = await post('Смета');
    await change('chat_messages', original.id, { message_type: 'file' });
    await queue.collect([original.id]);
    const sender = { sendNotification: vi.fn().mockResolvedValue({ status: 'sent', telegramMessageId: 700 }) };
    const forward = new ForwardNotifications(queue, sender, vi.fn());
    await forward.execute();
    await forward.execute();
    expect(sender.sendNotification).toHaveBeenCalledTimes(2);
    for (const id of ['502', '503']) {
      expect(sender.sendNotification).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          text: '👥 Группа CRM · Проект\nАнна\n\nСмета\n\n📎 Вложения доступны в CRM.',
        }),
      );
    }
    expect(await receiver.reply({ ...input, telegramId: '503' })).toBe('sent');
    const answer = await db.getModel('chat_messages').findOne({ where: { reply_to_message_id: original.id } });
    expect(String(answer?.get('author_id'))).toBe('3');
    await queue.collect();
    expect((await queue.claim())?.telegramId).toBe('502');
    expect(await queue.claim()).toBeNull();
  });

  it('ignores history, systems, muted members, deleted messages and a rolled-back insert', async () => {
    await post('Своё', '2');
    for (const changes of [{ created_at: new Date(0) }, { deleted_at: new Date() }, { message_type: 'system' }]) {
      const message = await post();
      await change('chat_messages', message.id, changes);
    }
    await queue.collect();
    expect(await queue.claim()).toBeNull();
    await change('chat_members', '12', { is_muted: true });
    await post();
    await queue.collect();
    await change('chat_members', '12', { is_muted: false });
    committed.mockClear();
    await expect(
      db.sequelize.transaction(async (transaction) => {
        await send.execute({ chatId, actorId: '1', text: 'Отмена', replyToMessageId: null }, transaction);
        expect(committed).not.toHaveBeenCalled();
        throw Error('cancel');
      }),
    ).rejects.toThrow('cancel');
    expect(committed).not.toHaveBeenCalled();
    await queue.collect();
    expect(await queue.claim()).toBeNull();
  });

  it.each(['group', 'direct'])('rechecks the %s sender after dismissal during delivery or recovery', async (type) => {
    await change('chats', chatId, { type });
    const queued = await post('В очереди');
    const missed = await post('Отложенное событие');
    await queue.collect([queued.id]);
    expect(await db.getModel(CHAT_DELIVERIES).count()).toBe(1);

    await change('chat_members', '11', { user_id: null, left_at: new Date() });
    for (const message of [queued, missed]) await change('chat_messages', message.id, { author_id: null });
    await queue.collect();

    if (type === 'group') {
      for (const message of [queued, missed]) {
        const delivery = await queue.claim();
        if (!delivery) throw Error('Missing group message');
        expect(delivery.messageId).toBe(message.id);
        expect(delivery.telegramId).toBe('502');
        await queue.finish(delivery, null);
      }
    }
    await queue.collect();
    expect(await queue.claim()).toBeNull();
  });

  it('isolates routes, retries and reply markers across bots even if Telegram message numbers coincide', async () => {
    const accounts = new TelegramLinks(new NocoBaseLinkRepository(db), linkCodes);
    await deliver();
    const pending = await post('Старое сообщение');
    await queue.collect([pending.id]);
    activeBotId = bot.id + 1;
    const other = { ...bot, id: activeBotId };
    const missed = await post('Событие после замены');
    await queue.collect([missed.id]);
    expect(await db.getModel(CHAT_DELIVERIES).count({ where: { message_id: missed.id } })).toBe(0);
    expect(await queue.claim()).toBeNull();
    expect(await receiver.reply(input)).toBe('unavailable');
    activeBotId = bot.id;
    expect(await receiver.reply(input)).toBe('sent');
    expect((await queue.claim())?.messageId).toBe(pending.id);

    activeBotId = other.id;
    await accounts.disconnect('2');
    expect(await db.getModel(CHAT_DELIVERIES).count()).toBe(0);
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(0);
    const { url } = await accounts.issue('2', other);
    expect(await accounts.connect(new URL(url).searchParams.get('start') || '', input.telegramId, other.id)).toBe(
      'linked',
    );
    expect(await receiver.reply(input)).toBe('unavailable');
    await queue.collect();
    expect(await queue.claim()).toBeNull();
    const current = await deliver();
    expect(await receiver.reply(input)).toBe('sent');
    expect((await latestInCrm()).replyToMessageId).toBe(current.id);
  });

  it('blocks new deliveries, queued retries and replies without a direct or department role', async () => {
    await deliver();
    await post('Повторная доставка');
    await queue.collect();
    const pending = await queue.claim();
    if (!pending) throw Error('Missing delivery');
    await queue.finish(pending, new Date(0));

    await db.getModel('rolesUsers').destroy({ where: { userId: 2 } });
    const blocked = await post('Нет доступа');
    await queue.collect([blocked.id]);
    expect(await db.getModel(CHAT_DELIVERIES).count({ where: { message_id: blocked.id } })).toBe(0);
    expect(await queue.claim()).toBeNull();
    expect(await receiver.reply(input)).toBe('unavailable');
    const download = vi.fn();
    expect(await receiver.reply({ ...input, file: { name: 'Текст.txt', mimeType: 'text/plain', download } })).toBe(
      'unavailable',
    );
    expect(download).not.toHaveBeenCalled();
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(0);

    await db.getModel('departmentsRoles').create({ departmentId: 22, roleName: 'member' });
    expect(await queue.claim()).toBeNull();
    await db.getModel('departmentsRoles').create({ departmentId: 21, roleName: 'member' });
    expect((await queue.claim())?.messageId).toBe(pending.messageId);
    expect(await receiver.reply(input)).toBe('sent');
    await db.getModel('departmentsRoles').destroy({ where: { departmentId: 21 } });
    expect(await receiver.reply({ ...input, messageId: 702 })).toBe('unavailable');
  });

  it('rechecks the last role when a file finishes downloading and rolls back its reply', async () => {
    await deliver();
    const file = {
      name: 'Текст.txt',
      mimeType: 'text/plain',
      download: async () => {
        await db.getModel('rolesUsers').destroy({ where: { userId: 2 } });
        return Buffer.from('Вложение');
      },
    };
    expect(await receiver.reply({ ...input, file })).toBe('unavailable');
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(0);
    expect(await db.getModel('chat_messages').count()).toBe(1);
    expect(objects.size).toBe(0);
  });

  it('rechecks membership before forwarding or accepting a reply, including rejoining the same group', async () => {
    await deliver();
    await post('В очереди');
    await queue.collect();
    await change('chat_members', '12', { left_at: new Date() });
    expect(await queue.claim()).toBeNull();
    expect(await receiver.reply(input)).toBe('unavailable');
    await db
      .getModel('chat_members')
      .create({ id: 13, user_id: 2, chat_id: chatId, member_name: 'Борис', role: 'member', joined_at: new Date() });
    expect(await receiver.reply(input)).toBe('unavailable');
    expect(await queue.claim()).toBeNull();
  });

  it('rolls back the reply marker on failure and clears routes when unlinking', async () => {
    const message = await deliver();
    const failing = new NocoBaseChatReplies(
      db,
      () => ({
        execute: async () => {
          throw Error('offline');
        },
      }),
      botId,
    );
    await expect(failing.reply(input)).rejects.toThrow('offline');
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(0);
    expect(await receiver.reply(input)).toBe('sent');
    await change('chat_messages', message.id, { deleted_at: new Date() });
    expect(await receiver.reply({ ...input, messageId: 703 })).toBe('unavailable');
    await db.getModel(LINK_COLLECTION).destroy({ where: { userId: 2 } });
    expect(await db.getModel(CHAT_DELIVERIES).count()).toBe(0);
    expect(await db.getModel(CHAT_REPLIES).count()).toBe(0);
    expect(await receiver.reply(input)).toBe('unavailable');
    await db.getModel(LINK_COLLECTION).create({ userId: 2, botId: bot.id, telegramId: 509, chatsSince: new Date() });
    expect(await receiver.reply({ ...input, telegramId: '509' })).toBe('unavailable');
  });
});
