/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type NotificationManager from '@nocobase/plugin-notification-manager';
import type { Plugin } from '@nocobase/server';
import { QueryTypes, type Model, type Transaction } from 'sequelize';
import type { PermitDocumentDeadlineStore } from '../../application/NotifyPermitDocumentDeadlines';
import type {
  PermitDocumentNotificationContext,
  QueuedPermitDocumentNotification,
} from '../../domain/permit-document/PermitDocumentNotificationPolicy';
import { isPermitDocumentStatus, toCalendarDate } from '../../domain/permit-document/PermitDocumentPolicy';

const CHANNEL_NAME = 'log_company_permit_documents';
const CHANNEL_TYPE = 'in-app-message';
const RECIPIENT_ROLE = 'Сертификатчик';
const QUEUE_TABLE = 'permit_document_notifications';
const DELIVERY_BATCH_SIZE = 100;

export class NocoBasePermitDocumentNotifications implements PermitDocumentDeadlineStore {
  constructor(private readonly plugin: Plugin) {}

  async findForDeadlines(dates: readonly string[]): Promise<PermitDocumentNotificationContext[]> {
    const rows: Model[] = await this.plugin.db.getRepository('permit_documents').find({
      filter: { valid_until: { $in: [...dates] } },
      fields: ['id', 'title', 'valid_until', 'status'],
    });
    return rows.flatMap((row) => {
      const status: unknown = row.get('status');
      return isPermitDocumentStatus(status)
        ? [
            {
              documentId: String(row.get('id')),
              title: String(row.get('title')),
              validUntil: toCalendarDate(row.get('valid_until')),
              status,
            },
          ]
        : [];
    });
  }

  async listFinalDayStatusCheckIds(today: string, limit: number): Promise<string[]> {
    const records: Model[] = await this.plugin.db.getRepository('permit_documents').find({
      filter: {
        valid_until: today,
        category: { $ne: 'voluntary' },
        external_id: { $ne: null },
        sync_status: 'SUCCESS',
        status: 'valid',
      },
      fields: ['id'],
      sort: ['id'],
      limit,
    });
    return records.map((record) => String(record.get('id')));
  }

  async queueNotification(notice: QueuedPermitDocumentNotification, transaction?: Transaction): Promise<boolean> {
    const [, inserted] = await this.plugin.db.getModel(QUEUE_TABLE).findOrCreate({
      where: { notification_key: notice.key },
      defaults: { title: notice.title, content: notice.content, queued_at: new Date() },
      transaction,
    });
    return inserted;
  }

  async deliverPending(): Promise<number> {
    const { db, app } = this.plugin;
    const model = db.getModel(QUEUE_TABLE);
    const pending = await model.findAll({
      attributes: ['notification_key'],
      where: { sent_at: null },
      order: [
        ['queued_at', 'ASC'],
        ['notification_key', 'ASC'],
      ],
      limit: DELIVERY_BATCH_SIZE,
    });
    if (!pending.length) return 0;

    const manager = app.pm.get<NotificationManager>('notification-manager');
    const NativeChannel = manager?.channelTypes?.get(CHANNEL_TYPE)?.Channel;
    if (!NativeChannel || !db.getCollection('notificationInAppMessages')) {
      throw new Error('NocoBase in-app notifications are unavailable.');
    }
    const [channel] = await db.getModel('notificationChannels').findOrCreate({
      where: { name: CHANNEL_NAME },
      defaults: { title: 'Разрешительные документы', notificationType: CHANNEL_TYPE, options: {} },
    });
    if (channel.get('notificationType') !== CHANNEL_TYPE) {
      throw new Error('The permit document notification channel must use in-app messages.');
    }
    const nativeChannel = new NativeChannel(app);
    const userIds = await this.findCertifierUserIds();
    let delivered = 0;
    for (const row of pending) {
      const sent = await db.sequelize.transaction(async (transaction) => {
        const notice = await model.findOne({
          where: { notification_key: row.get('notification_key'), sent_at: null },
          lock: transaction.LOCK.UPDATE,
          transaction,
        });
        if (!notice) return false;
        if (userIds.length) {
          const result = await nativeChannel.send({
            channel: { name: CHANNEL_NAME, notificationType: CHANNEL_TYPE, options: {} },
            message: { title: notice.get('title'), content: notice.get('content') },
            receivers: { type: 'userId', value: userIds },
            transaction,
          });
          if (result.status !== 'success') throw new Error('NocoBase failed to persist an in-app notification.');
        }
        await notice.update({ sent_at: new Date() }, { transaction });
        return true;
      });
      if (sent) delivered += 1;
    }
    return delivered;
  }

  private async findCertifierUserIds(): Promise<number[]> {
    const rows = await this.plugin.db.sequelize.query<{ userId: number | string }>(
      `select distinct membership."userId" from "rolesUsers" membership
       join roles role on role.name = membership."roleName"
       join users account on account.id = membership."userId"
       where role.title = :title`,
      { type: QueryTypes.SELECT, replacements: { title: RECIPIENT_ROLE } },
    );
    return rows.map(({ userId }) => Number(userId));
  }
}
