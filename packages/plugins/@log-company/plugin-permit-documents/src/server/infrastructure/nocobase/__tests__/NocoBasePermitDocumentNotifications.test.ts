/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { createMockServer, type MockServer } from '@nocobase/test';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotifyPermitDocumentDeadlines } from '../../../application/NotifyPermitDocumentDeadlines';
import notificationsCollection from '../../../collections/permitDocumentNotifications';
import { PermitDocumentStatusNotifications } from '../../../interfaces/hooks/PermitDocumentStatusNotifications';
import { NocoBasePermitDocumentNotifications } from '../NocoBasePermitDocumentNotifications';
import { PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED } from '../NocoBasePermitDocumentRepository';

describe('native permit document notifications', () => {
  let app: MockServer;
  let plugin: Plugin;
  let notifications: NocoBasePermitDocumentNotifications;
  let recipientId: number;
  let observerId: number;

  beforeEach(async () => {
    app = await createMockServer({
      plugins: [
        'field-sort',
        'users',
        'auth',
        'error-handler',
        'acl',
        'data-source-manager',
        'data-source-main',
        'notification-manager',
        'notification-in-app-message',
      ],
    });
    await app.pm.get('auth')?.install();
    app.db.collection({ name: 'systemSettings', fields: [{ name: 'roleMode', type: 'string' }] });
    await app.db.getModel('systemSettings').sync();
    app.db.collection(notificationsCollection);
    app.db.collection({
      name: 'permit_documents',
      fields: [
        { name: 'title', type: 'string' },
        { name: 'valid_until', type: 'dateOnly' },
        { name: 'status', type: 'string' },
        { name: 'sync_status', type: 'string' },
        { name: 'category', type: 'string' },
        { name: 'external_id', type: 'string' },
      ],
    });
    await app.db.getCollection('permit_documents').model.sync();
    await app.db.getModel(notificationsCollection.name).sync();
    await app.db.getRepository('roles').create({ values: { name: 'role-fixture', title: 'Сертификатчик' } });
    const users = app.db.getRepository('users');
    recipientId = Number(
      (await users.create({ values: { nickname: 'Получатель', roles: ['role-fixture'] } })).get('id'),
    );
    observerId = Number((await users.create({ values: { nickname: 'Другой сотрудник' } })).get('id'));
    plugin = { db: app.db, app } as unknown as Plugin;
    notifications = new NocoBasePermitDocumentNotifications(plugin);
    new PermitDocumentStatusNotifications(plugin, notifications).register();
  });

  afterEach(async () => {
    await app?.destroy();
  });

  it('delivers once to the configured role through the native inbox and selects only eligible final-day checks', async () => {
    const documents = app.db.getRepository('permit_documents');
    const current = { status: 'valid', category: 'ordinary', sync_status: 'SUCCESS', external_id: '55' };
    const lastDay = await documents.create({
      values: { ...current, title: 'Последний день', valid_until: '2026-12-09' },
    });
    await documents.create({ values: { ...current, title: 'Неделя', valid_until: '2026-12-16' } });
    await documents.create({ values: { ...current, title: 'Истёк', valid_until: '2026-12-08' } });
    await documents.create({
      values: { ...current, category: 'voluntary', title: 'Добровольный', valid_until: '2026-12-09' },
    });
    await documents.create({
      values: { ...current, sync_status: 'ERROR', title: 'Ошибка', valid_until: '2026-12-09' },
    });

    await expect(notifications.listFinalDayStatusCheckIds('2026-12-09', 10)).resolves.toEqual([
      String(lastDay.get('id')),
    ]);
    const job = new NotifyPermitDocumentDeadlines(notifications, { now: () => new Date('2026-12-08T14:05:00Z') });
    await job.execute();
    await job.execute();
    await expect(notifications.deliverPending()).resolves.toBe(2);
    await expect(new NocoBasePermitDocumentNotifications(plugin).deliverPending()).resolves.toBe(0);

    const inbox = app.db.getRepository('notificationInAppMessages');
    const recipients: Model[] = await inbox.find({ filter: { userId: recipientId } });
    expect(recipients.map((row) => row.get('title'))).toEqual(
      expect.arrayContaining(['До окончания действия документа осталась неделя', 'Срок действия документа истёк']),
    );
    expect(recipients).toHaveLength(2);
    await expect(inbox.count({ filter: { userId: observerId } })).resolves.toBe(0);
    const user = await app.db.getRepository('users').findOne({ filterByTk: recipientId });
    const agent = await app.agent().login(user);
    const response = await agent.resource('myInAppChannels').list();
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([expect.objectContaining({ name: 'log_company_permit_documents' })]);
    const root = await app.db.getRepository('users').findOne({ filter: { 'roles.name': 'root' } });
    const rootAgent = await app.agent().login(root);
    expect((await rootAgent.resource(notificationsCollection.name).list()).status).toBe(404);
  });

  it('rolls back queued status notifications and shares the expiry event key with the deadline job', async () => {
    const statusChange = {
      documentId: '44',
      title: 'ДС-44',
      previousStatus: 'valid',
      status: 'terminated',
      previousSection: 'active',
      section: 'archived',
      validUntil: '2026-12-09',
      checkedAt: new Date('2026-12-09T08:00:00Z'),
    };
    const emit = (transaction: Parameters<typeof notifications.queueNotification>[1]) =>
      app.db.emitAsync(PERMIT_DOCUMENT_WORKSPACE_STATUS_CHANGED, { ...statusChange, transaction });
    await expect(
      app.db.sequelize.transaction(async (transaction) => {
        await emit(transaction);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    await expect(notifications.deliverPending()).resolves.toBe(0);
    await app.db.sequelize.transaction(emit);
    await expect(
      notifications.queueNotification({ key: '44:expired:2026-12-09', title: 'Дубликат', content: 'Дубликат' }),
    ).resolves.toBe(false);
    await expect(notifications.deliverPending()).resolves.toBe(1);
    const message = await app.db
      .getRepository('notificationInAppMessages')
      .findOne({ filter: { userId: recipientId } });
    expect(message?.get('content')).toContain('Прекращен');
  });
});
