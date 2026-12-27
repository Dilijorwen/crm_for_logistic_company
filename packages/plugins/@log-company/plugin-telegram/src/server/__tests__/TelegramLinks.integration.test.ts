/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, type Database } from '@nocobase/database';
import { Application, type Plugin } from '@nocobase/server';
import { randomUUID } from 'node:crypto';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TelegramLinks } from '../application/TelegramLinks';
import collection from '../collections/telegramLinks';
import deliveries from '../collections/telegramDeliveries';
import {
  DELIVERY_COLLECTION,
  INBOX_COLLECTION,
  NocoBaseNotificationQueue,
} from '../infrastructure/NocoBaseNotificationQueue';
import NotificationMigration from '../migrations/20261221030000-forward-notifications';
import { linkCodes } from '../infrastructure/LinkCodes';
import { LINK_COLLECTION, NocoBaseLinkRepository } from '../infrastructure/NocoBaseLinkRepository';
import { TelegramController } from '../interfaces/TelegramController';
import { CHAT_DELIVERIES, CHAT_REPLIES } from '../infrastructure/NocoBaseChatQueue';
import TelegramMigration from '../migrations/20261221010000-telegram-user-reference';
import PreserveUniqueness from '../migrations/20261221020000-preserve-telegram-uniqueness';
import BotMigration from '../migrations/20261227010000-bind-telegram-bot';
import { defineRoles } from './telegramRoles';

const run = process.env.TELEGRAM_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';
const botUsername = 'glg_crm_test_bot';
const bot = { id: 5098765432, username: botUsername };
const getCode = (url: string) => new URL(url).searchParams.get('start') || '';

describe.runIf(run)('Telegram links in PostgreSQL', () => {
  let db: Database;
  let links: TelegramLinks;
  let repository: NocoBaseLinkRepository;

  beforeAll(async () => {
    if (
      !process.env.DB_DATABASE?.startsWith('telegram_test') ||
      !process.env.DB_TEST_PREFIX?.startsWith('telegram_test')
    ) {
      throw new Error('Tests require an isolated telegram_test database');
    }
    db = await createMockDatabase();
    await db.clean({ drop: true });
    db.collection({ name: 'users', autoGenId: false, fields: [{ name: 'id', type: 'bigInt', primaryKey: true }] });
    defineRoles(db);
    db.collection(collection);
    db.collection({
      name: INBOX_COLLECTION,
      autoGenId: false,
      fields: [
        { name: 'id', type: 'uuid', primaryKey: true },
        { name: 'userId', type: 'bigInt' },
        { name: 'channelName', type: 'string' },
        { name: 'title', type: 'text' },
        { name: 'content', type: 'text' },
        { name: 'status', type: 'string' },
      ],
    });
    db.collection(deliveries);
    await db.sync();
    const context = {
      db,
      sequelize: db.sequelize,
      queryInterface: db.sequelize.getQueryInterface(),
    };
    const migration = new TelegramMigration(context);
    await migration.up();
    await migration.up();
    const preserve = new PreserveUniqueness(context);
    await preserve.up();
    await preserve.up();
    const employees = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    await db.getModel('users').bulkCreate(employees.map((id) => ({ id })));
    await db.getModel('roles').create({ name: 'member' });
    await db.getModel('rolesUsers').bulkCreate(employees.map((userId) => ({ userId, roleName: 'member' })));
    await db.getModel(LINK_COLLECTION).create({ userId: 6, telegramId: 606 });
    await db
      .getModel(INBOX_COLLECTION)
      .create({ id: randomUUID(), userId: 6, title: 'До установки', createdAt: new Date(0) });
    // Reproduce the 2.0.61 schema with an existing link before running the upgrade.
    const accounts = db.getCollection(LINK_COLLECTION);
    await context.queryInterface.removeColumn(
      accounts.model.getTableName(),
      accounts.getField('notificationsSince').columnName(),
    );
    const notifications = new NotificationMigration(context);
    await notifications.up();
    const upgraded = await accounts.model.findByPk('6');
    expect(upgraded?.get('notificationsSince')).toBeInstanceOf(Date);
    await notifications.up();
    expect((await accounts.model.findByPk('6'))?.get('notificationsSince')).toEqual(
      upgraded?.get('notificationsSince'),
    );
    await accounts.model.create({ userId: 9, telegramId: 609, notificationsSince: new Date(0) });
    await context.queryInterface.removeColumn(accounts.model.getTableName(), accounts.getField('botId').columnName());
    const binding = new BotMigration(context);
    await binding.up();
    expect((await accounts.model.findByPk('9'))?.get('botId')).toBeNull();
    await accounts.model.update({ botId: bot.id }, { where: { userId: 6 } });
    await binding.up();
    await db.sync();
    await db.sync();
    repository = new NocoBaseLinkRepository(db);
    links = new TelegramLinks(repository, linkCodes);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('keeps exactly one unique index per account and code after startup syncs', async () => {
    const table = db.getCollection(LINK_COLLECTION).model.getTableName();
    const indexes = (await db.sequelize.getQueryInterface().showIndex(table)) as Array<{
      unique: boolean;
      fields: { attribute: string }[];
    }>;
    for (const field of ['telegramId', 'digest']) {
      const column = db.getCollection(LINK_COLLECTION).getField(field).columnName();
      expect(
        indexes.filter((index) => index.unique && index.fields.length === 1 && index.fields[0].attribute === column),
      ).toHaveLength(1);
    }
  });

  it('stores only the digest, replaces previous links and allows exactly one concurrent consumer', async () => {
    const first = await links.issue('1', bot);
    const second = await links.issue('1', bot);
    const code = getCode(second.url);
    const row = await db.getModel(LINK_COLLECTION).findByPk('1');
    expect(row?.get('digest')).toBe(linkCodes.digest(code));
    expect(JSON.stringify(row)).not.toContain(code);
    expect(await links.connect(getCode(first.url), '501', bot.id)).toBe('invalid');
    expect(await links.connect(code, '501', bot.id + 1)).toBe('invalid');
    const results = await Promise.all(['501', '502'].map((id) => links.connect(code, id, bot.id)));
    expect(results.sort()).toEqual(['invalid', 'linked']);
    expect(await links.connect(code, '503', bot.id)).toBe('invalid');
    await expect(links.issue('1', bot)).rejects.toMatchObject({ code: 'linked' });
    await links.cancel('1');
    expect((await links.status('1', bot)).linked).toBe(true);
    await links.disconnect('1');
    expect((await links.status('1', bot)).linked).toBe(false);
  });

  it('preserves legacy accounts without assigning new deliveries to an unknown bot', async () => {
    const queue = new NocoBaseNotificationQueue(db, () => bot.id);
    const id = randomUUID();
    await db.getModel(INBOX_COLLECTION).create({ id, userId: 9, title: 'Неизвестный бот' });
    await queue.collect([id]);
    expect(await db.getModel(DELIVERY_COLLECTION).findByPk(id)).toBeNull();
    expect(await links.status('9', bot)).toEqual({
      linked: false,
      available: true,
      botUsername,
      requiresReconnect: true,
    });
    await expect(links.issue('9', bot)).rejects.toMatchObject({ code: 'linked' });
    expect(String((await db.getModel(LINK_COLLECTION).findByPk('9'))?.get('telegramId'))).toBe('609');
    await links.disconnect('9');
    const next = await links.issue('9', bot);
    expect(await links.connect(getCode(next.url), '609', bot.id)).toBe('linked');
    expect((await links.status('9', bot)).linked).toBe(true);
    await queue.collect([id]);
    expect(await db.getModel(DELIVERY_COLLECTION).findByPk(id)).toBeNull();
    await links.disconnect('9');
  });

  it('prevents one Telegram account from linking to two employees and cascades user deletion', async () => {
    const invitations = await Promise.all(['2', '3'].map((id) => links.issue(id, bot)));
    const results = await Promise.all(
      invitations.map(({ url }) => links.connect(getCode(url), '900719925474099', bot.id)),
    );
    expect(results.slice().sort()).toEqual(['linked', 'taken']);
    const winner = String(results.indexOf('linked') + 2);
    await db.getModel('users').destroy({ where: { id: winner } });
    expect(await db.getModel(LINK_COLLECTION).findByPk(winner)).toBeNull();
    await expect(links.issue(winner, bot)).rejects.toMatchObject({ code: 'missing' });
  });

  it('rejects expired links including the deadline, and cancelled links', async () => {
    const invitation = await links.issue('4', bot);
    const code = getCode(invitation.url);
    expect(await repository.consume(linkCodes.digest(code), '510', new Date(invitation.expiresAt), bot.id)).toBe(
      'invalid',
    );
    await links.cancel('4');
    expect(await links.connect(code, '510', bot.id)).toBe('invalid');
  });

  it('uses the logged-in owner, blocks direct access, and returns only the account status', async () => {
    const app = new Application({
      database: { dialect: 'sqlite', storage: ':memory:' },
      resourcer: { prefix: '/api' },
      acl: false,
      dataWrapping: false,
      registerActions: true,
    });
    try {
      app.resourceManager.define({
        name: LINK_COLLECTION,
        actions: {
          list: async (ctx) => {
            ctx.body = [];
          },
        },
      });
      let activeBot: typeof bot | undefined = undefined;
      new TelegramController({ app } as Plugin, links, () => activeBot).register();
      for (const name of [DELIVERY_COLLECTION, CHAT_DELIVERIES, CHAT_REPLIES])
        app.resourceManager.define({
          name,
          actions: {
            list: async (ctx) => {
              ctx.body = [];
            },
          },
        });
      let actor: string | undefined;
      app.resourceManager.use(
        async (ctx, next) => {
          if (actor) ctx.state.currentUser = { id: actor };
          await next();
        },
        { tag: 'test-authentication', before: 'auth' },
      );
      const agent = supertest(app.callback());
      const post = (action: string, values = {}) => agent.post('/api/myTelegram:' + action).send(values);
      expect((await post('issue')).status).toBe(401);
      actor = '5';
      expect((await agent.get('/api/myTelegram:issue')).status).toBe(403);
      expect((await post('issue', { userId: '4' })).status).toBe(400);
      expect((await agent.get('/api/lc_telegram_links:list')).status).toBe(403);
      expect((await agent.get('/api/lc_telegram_deliveries:list')).status).toBe(403);
      expect((await agent.get('/api/lc_telegram_chat_deliveries:list')).status).toBe(403);
      expect((await agent.get('/api/lc_telegram_chat_replies:list')).status).toBe(403);
      expect((await post('status')).body).toEqual({ linked: false, available: false });
      expect((await post('issue')).status).toBe(503);
      activeBot = bot;
      expect((await post('issue', { botUsername: 'another_bot' })).status).toBe(400);
      const issued = await post('issue');
      expect(issued.status).toBe(200);
      expect(issued.body.url).toMatch(/^https:\/\/t\.me\/glg_crm_test_bot\?start=[\w-]{43}$/);
      expect(issued.headers['cache-control']).toBe('no-store');
      expect(await links.connect(getCode(issued.body.url), '514', bot.id)).toBe('linked');
      expect((await post('status')).body).toEqual({ linked: true, available: true, botUsername });
      expect((await post('issue')).status).toBe(409);
      activeBot = { ...bot, username: 'renamed_bot' };
      expect((await post('status')).body).toEqual({ linked: true, available: true, botUsername: 'renamed_bot' });
      activeBot = undefined;
      expect((await post('status')).body).toEqual({ linked: true, available: false });
      activeBot = { ...bot, id: bot.id + 1 };
      expect((await post('status')).body).toEqual({
        linked: false,
        available: true,
        botUsername,
        requiresReconnect: true,
      });
      expect((await post('issue')).status).toBe(409);
      activeBot = bot;
      actor = '4';
      expect((await post('disconnect')).body).toEqual({ linked: false, available: true, botUsername });
      expect((await links.status('5', bot)).linked).toBe(true);
      actor = '5';
      expect((await post('disconnect')).body).toEqual({ linked: false, available: true, botUsername });
    } finally {
      await app.destroy();
    }
  });

  it('keeps new process messages in NocoBase during event delivery and catch-up', async () => {
    const queue = new NocoBaseNotificationQueue(db, () => bot.id);
    const id = randomUUID();
    await db
      .getModel(INBOX_COLLECTION)
      .create({ id, userId: 6, channelName: 'log_company_process_messages', status: 'unread' });
    await queue.collect([id]);
    await queue.collect();
    expect(await db.getModel(DELIVERY_COLLECTION).findByPk(id)).toBeNull();
    await db.getModel(DELIVERY_COLLECTION).create({ message_id: id, user_id: 6, next_attempt_at: new Date(0) });
    expect(await queue.claim()).toBeNull();
  });

  it('only collects committed personal messages, skipping history and duplicates without marking them read', async () => {
    const queue = new NocoBaseNotificationQueue(db, () => bot.id);
    const inbox = db.getModel(INBOX_COLLECTION);
    const id = randomUUID();
    await db.sequelize.transaction(async (transaction) => {
      await inbox.bulkCreate(
        [
          { id, userId: 6, title: 'Срок документа', content: 'Осталось 7 дней', status: 'unread' },
          { id: randomUUID(), userId: 7, title: 'Без привязки', status: 'unread' },
        ],
        { transaction, hooks: false, returning: false },
      );
      await queue.collect([id]);
      expect(await queue.claim()).toBeNull();
    });
    await Promise.all([queue.collect(), queue.collect([id])]);
    const work = (await Promise.all([queue.claim(), queue.claim()])).filter((item) => item !== null);
    expect(work).toEqual([
      {
        messageId: id,
        telegramId: '606',
        title: 'Срок документа',
        content: 'Осталось 7 дней',
        createdAt: (await inbox.findByPk(id))?.get('createdAt'),
        attempts: 1,
      },
    ]);
    if (!work[0]) throw new Error('No message claimed');
    await queue.finish(work[0], null);
    await queue.collect();
    expect(await queue.claim()).toBeNull();
    expect((await inbox.findByPk(id))?.get('status')).toBe('unread');
    await inbox.destroy({ where: { id } });
    expect(await db.getModel(DELIVERY_COLLECTION).findByPk(id)).toBeNull();
  });

  it('keeps new and queued notifications inside CRM when the employee loses the last role', async () => {
    const queue = new NocoBaseNotificationQueue(db, () => bot.id);
    const inbox = db.getModel(INBOX_COLLECTION);
    const first = randomUUID();
    const second = randomUUID();
    try {
      await inbox.create({ id: first, userId: 6, title: 'В очереди' });
      await queue.collect([first]);
      expect(await db.getModel(DELIVERY_COLLECTION).findByPk(first)).not.toBeNull();
      await db.getModel('rolesUsers').destroy({ where: { userId: 6 } });
      await inbox.create({ id: second, userId: 6, title: 'Без доступа' });
      await queue.collect();
      expect(await db.getModel(DELIVERY_COLLECTION).findByPk(second)).toBeNull();
      expect(await queue.claim()).toBeNull();
    } finally {
      await inbox.destroy({ where: { id: [first, second] } });
      await db.getModel('rolesUsers').create({ userId: 6, roleName: 'member' });
    }
  });

  it('ignores rollbacks, drops pending retries on disconnect and never forwards them to a new account', async () => {
    const queue = new NocoBaseNotificationQueue(db, () => bot.id);
    const inbox = db.getModel(INBOX_COLLECTION);
    const first = await links.issue('8', bot);
    expect(await links.connect(getCode(first.url), '608', bot.id)).toBe('linked');
    await expect(
      db.sequelize.transaction(async (transaction) => {
        await inbox.create({ id: randomUUID(), userId: 8, title: 'Отменено' }, { transaction });
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    await queue.collect();
    expect(await queue.claim()).toBeNull();
    const id = randomUUID();
    await inbox.create({ id, userId: 8, title: 'Личное' });
    await queue.collect([id]);
    const delivery = await queue.claim();
    if (!delivery) throw new Error('Missing first attempt');
    expect(delivery.telegramId).toBe('608');
    await queue.finish(delivery, new Date(0));
    const replacement = new NocoBaseNotificationQueue(db, () => bot.id + 1);
    expect(await replacement.claim()).toBeNull();
    const retry = await new NocoBaseNotificationQueue(db, () => bot.id).claim();
    expect(retry?.attempts).toBe(2);
    await queue.finish(delivery, null);
    expect((await db.getModel(DELIVERY_COLLECTION).findByPk(id))?.get('next_attempt_at')).not.toBeNull();
    await links.disconnect('8');
    expect(await db.getModel(DELIVERY_COLLECTION).findByPk(id)).toBeNull();
    const second = await links.issue('8', bot);
    expect(await links.connect(getCode(second.url), '609', bot.id)).toBe('linked');
    await queue.collect();
    expect(await queue.claim()).toBeNull();
  });
});
