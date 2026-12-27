/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import type { Delivery, NotificationQueue } from '../application/ForwardNotifications';
import { LINK_COLLECTION } from './NocoBaseLinkRepository';
import { linkedUserHasRole } from './linkedUserAccess';

export const DELIVERY_COLLECTION = 'lc_telegram_deliveries';
export const INBOX_COLLECTION = 'notificationInAppMessages';

export class NocoBaseNotificationQueue implements NotificationQueue {
  constructor(
    private readonly db: Database,
    private readonly botId: () => number | undefined,
  ) {}

  private get tables() {
    const links = this.db.getCollection(LINK_COLLECTION);
    const messages = this.db.getCollection(INBOX_COLLECTION);
    return {
      links: links.getRealTableName(true),
      messages: messages.getRealTableName(true),
      deliveries: this.db.getCollection(DELIVERY_COLLECTION).getRealTableName(true),
      owner: links.getRealFieldName('userId', true),
      bot: links.getRealFieldName('botId', true),
      telegram: links.getRealFieldName('telegramId', true),
      since: links.getRealFieldName('notificationsSince', true),
      channel: messages.getRealFieldName('channelName', true),
      recipient: messages.getRealFieldName('userId', true),
      createdAt: messages.getRealFieldName('createdAt', true),
    };
  }

  async collect(messageIds?: string[]): Promise<void> {
    if (messageIds?.length === 0) return;
    const t = this.tables;
    // The event only hints at IDs. Resolve both recipients from committed CRM records.
    await this.db.sequelize.query(
      `INSERT INTO ${t.deliveries} (message_id, user_id, next_attempt_at, attempts)
       SELECT m.id, l.${t.owner}, LEAST(m.${t.createdAt}, NOW()), 0
       FROM ${t.messages} m
       JOIN ${t.links} l ON l.${t.owner} = m.${t.recipient} AND l.${t.bot}=:botId
       WHERE l.${t.telegram} IS NOT NULL AND m.${t.createdAt} >= l.${t.since}
         AND ${linkedUserHasRole(this.db, t.owner)}
         AND m.${t.channel} IS DISTINCT FROM 'log_company_process_messages'
         ${messageIds ? 'AND m.id IN (:messageIds)' : ''}
         AND NOT EXISTS (SELECT 1 FROM ${t.deliveries} d WHERE d.message_id = m.id)
       ON CONFLICT (message_id) DO NOTHING`,
      { replacements: { botId: this.botId() ?? null, messageIds: messageIds ?? [] } },
    );
  }

  async claim(): Promise<Delivery | null> {
    const t = this.tables;
    // Commit the short lease before contacting Telegram. An interrupted worker cannot block the queue.
    const [delivery] = await this.db.sequelize.query<Delivery>(
      `WITH pending AS (
         SELECT d.message_id, l.${t.telegram}::text AS recipient, m.title, m.content, m.${t.createdAt} AS created_at
           FROM ${t.deliveries} d
           JOIN ${t.links} l ON l.${t.owner} = d.user_id AND l.${t.bot}=:botId
           JOIN ${t.messages} m ON m.id = d.message_id AND m.${t.recipient} = d.user_id
          WHERE d.next_attempt_at <= NOW()
            AND l.${t.telegram} IS NOT NULL AND m.${t.createdAt} >= l.${t.since}
            AND ${linkedUserHasRole(this.db, t.owner)}
            AND m.${t.channel} IS DISTINCT FROM 'log_company_process_messages'
          ORDER BY d.next_attempt_at, d.message_id
          LIMIT 1 FOR UPDATE OF d SKIP LOCKED
       )
       UPDATE ${t.deliveries} d
          SET next_attempt_at = NOW() + INTERVAL '1 minute', attempts = d.attempts + 1
         FROM pending p WHERE p.message_id = d.message_id
       RETURNING d.message_id AS "messageId", p.recipient AS "telegramId",
         COALESCE(p.title, '') AS title, COALESCE(p.content, '') AS content, p.created_at AS "createdAt", d.attempts`,
      { type: QueryTypes.SELECT, replacements: { botId: this.botId() ?? null } },
    );
    return delivery ?? null;
  }

  async finish(delivery: Delivery, retryAt: Date | null): Promise<void> {
    await this.db
      .getModel(DELIVERY_COLLECTION)
      .update({ next_attempt_at: retryAt }, { where: { message_id: delivery.messageId, attempts: delivery.attempts } });
  }
}
