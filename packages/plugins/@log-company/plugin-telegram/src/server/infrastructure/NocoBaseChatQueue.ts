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
import { CHAT_PART_LENGTH, MAX_CHAT_CAPTION, MAX_QUOTE_LENGTH } from '../domain/TelegramChat';
import { LINK_COLLECTION } from './NocoBaseLinkRepository';
import { linkedUserHasRole } from './linkedUserAccess';

export const CHAT_DELIVERIES = 'lc_telegram_chat_deliveries';
export const CHAT_REPLIES = 'lc_telegram_chat_replies';

export function chatTables(db: Database) {
  const links = db.getCollection(LINK_COLLECTION);
  const members = db.getCollection('chat_members').getRealTableName(true);
  return {
    deliveries: db.getCollection(CHAT_DELIVERIES).getRealTableName(true),
    links: links.getRealTableName(true),
    owner: links.getRealFieldName('userId', true),
    bot: links.getRealFieldName('botId', true),
    telegram: links.getRealFieldName('telegramId', true),
    since: links.getRealFieldName('chatsSince', true),
    chats: db.getCollection('chats').getRealTableName(true),
    members,
    // Dismissal clears author_id. A group keeps its history, while a direct chat still needs a live peer.
    incoming: `m.author_id IS DISTINCT FROM r.user_id AND (c.type='group' OR EXISTS (
        SELECT 1 FROM ${members} peer WHERE peer.chat_id=c.id AND peer.user_id=m.author_id AND peer.left_at IS NULL
      ))`,
    messages: db.getCollection('chat_messages').getRealTableName(true),
    attachments: db.getCollection('chat_message_attachments').getRealTableName(true),
  };
}

type ClaimedPart = Omit<Delivery, 'chat'> & NonNullable<Delivery['chat']>;

export class NocoBaseChatQueue implements NotificationQueue {
  constructor(
    private readonly db: Database,
    private readonly botId: () => number | undefined,
  ) {}

  async collect(messageIds?: string[]): Promise<void> {
    if (messageIds?.length === 0) return;
    const t = chatTables(this.db);
    // Keep a terminal row for muted messages so that unmuting never replays their history.
    await this.db.sequelize.query(
      `INSERT INTO ${t.deliveries} (user_id, message_id, member_id, part, attachment_id, attempts, next_attempt_at)
       SELECT r.user_id, m.id, r.id, piece.part, piece.attachment_id, 0,
              CASE WHEN r.is_muted THEN NULL ELSE LEAST(m.created_at, NOW()) END
         FROM ${t.links} l
         JOIN ${t.members} r ON r.user_id = l.${t.owner} AND r.left_at IS NULL
         JOIN ${t.chats} c ON c.id = r.chat_id AND c.deleted_at IS NULL
         JOIN ${t.messages} m ON m.chat_id = c.id AND m.created_at >= GREATEST(l.${t.since}, r.joined_at)
        CROSS JOIN LATERAL (
          SELECT CASE WHEN m.message_type='file' AND COALESCE(char_length(m.text),0) <= :caption
                       AND EXISTS (SELECT 1 FROM ${t.attachments} a WHERE a.message_id=m.id)
                 THEN 0 ELSE GREATEST(0,(char_length(m.text)-1) / (:size))+1 END AS count
        ) AS chunks
        CROSS JOIN LATERAL (
          SELECT generate_series(0, chunks.count-1) AS part, NULL::bigint AS attachment_id
          UNION ALL
          SELECT chunks.count + (row_number() OVER (ORDER BY a.id))::integer - 1, a.id
            FROM ${t.attachments} a WHERE a.message_id=m.id AND m.message_type='file'
        ) AS piece
        WHERE l.${t.bot}=:botId AND l.${t.telegram} IS NOT NULL AND l.${t.since} IS NOT NULL
          AND ${linkedUserHasRole(this.db, t.owner)}
          AND ${t.incoming} AND m.deleted_at IS NULL AND m.message_type IN ('text','file')
          ${messageIds ? 'AND m.id IN (:messageIds)' : ''}
          AND NOT EXISTS (SELECT 1 FROM ${t.deliveries} d
             WHERE d.user_id=r.user_id AND d.message_id=m.id AND d.part=0)
       ON CONFLICT (user_id,message_id,part) DO NOTHING`,
      {
        replacements: {
          botId: this.botId() ?? null,
          size: CHAT_PART_LENGTH,
          caption: MAX_CHAT_CAPTION,
          messageIds: messageIds ?? [],
        },
      },
    );
  }

  async claim(): Promise<Delivery | null> {
    const t = chatTables(this.db);
    const [row] = await this.db.sequelize.query<ClaimedPart>(
      `WITH pending AS (
         SELECT d.user_id, d.message_id, d.part, l.${t.telegram}::text AS recipient,
                COALESCE(c.title,'') AS title, c.type='group' AS is_group, m.author_name,
                m.message_type='file' AS has_file,
                CASE WHEN m.reply_to_message_id IS NOT NULL THEN json_build_object(
                  'author', q.author_name, 'own', COALESCE(q.author_id=d.user_id, false),
                  'text', left(q.text, :quoteLength),
                  'fileName', CASE WHEN q.message_type='file' AND COALESCE(q.text,'')='' THEN
                    (SELECT a.file_name FROM ${t.attachments} a WHERE a.message_id=q.id ORDER BY a.id LIMIT 1)
                  END
                ) END AS reply,
                CASE WHEN d.attachment_id IS NOT NULL AND d.part>0 THEN ''
                     ELSE substring(COALESCE(m.text,'') FROM d.part * (:size) + 1 FOR :size) END AS body,
                GREATEST(0,(char_length(m.text)-1) / (:size))+1 AS parts
           FROM ${t.deliveries} d
           JOIN ${t.links} l ON l.${t.owner}=d.user_id AND l.${t.bot}=:botId
           JOIN ${t.messages} m ON m.id=d.message_id AND m.deleted_at IS NULL
           JOIN ${t.chats} c ON c.id=m.chat_id AND c.deleted_at IS NULL
           JOIN ${t.members} r ON r.id=d.member_id AND r.chat_id=c.id AND r.user_id=d.user_id
           LEFT JOIN ${t.messages} q ON q.id=m.reply_to_message_id AND q.chat_id=m.chat_id
             AND q.deleted_at IS NULL AND q.message_type IN ('text','file')
             AND q.created_at>=l.${t.since} AND q.created_at>=r.joined_at
          WHERE d.next_attempt_at <= NOW() AND r.left_at IS NULL AND NOT r.is_muted
            AND l.${t.telegram} IS NOT NULL AND m.created_at >= l.${t.since} AND m.created_at >= r.joined_at
            AND ${linkedUserHasRole(this.db, t.owner)}
            AND ${t.incoming} AND m.message_type IN ('text','file')
            AND NOT EXISTS (SELECT 1 FROM ${t.deliveries} prior WHERE prior.user_id=d.user_id
              AND prior.message_id=d.message_id AND prior.part<d.part AND prior.next_attempt_at IS NOT NULL)
          ORDER BY d.next_attempt_at,d.message_id,d.part,d.user_id
          LIMIT 1 FOR UPDATE OF d SKIP LOCKED
       )
       UPDATE ${t.deliveries} d SET next_attempt_at=NOW() +
          CASE WHEN d.attachment_id IS NULL THEN INTERVAL '1 minute' ELSE INTERVAL '5 minutes' END,
          attempts=d.attempts+1
         FROM pending p
        WHERE (d.user_id,d.message_id,d.part)=(p.user_id,p.message_id,p.part)
       RETURNING d.user_id::text AS "userId",d.message_id::text AS "messageId",d.member_id::text AS "memberId",
          d.attempts, d.part,p.parts,d.attachment_id::text AS "attachmentId",p.recipient AS "telegramId", p.title,p.body AS content,
          p.author_name AS author,p.is_group AS "isGroup",p.has_file AS "hasFile",p.reply`,
      {
        type: QueryTypes.SELECT,
        replacements: { botId: this.botId() ?? null, size: CHAT_PART_LENGTH, quoteLength: MAX_QUOTE_LENGTH + 1 },
      },
    );
    if (!row) return null;
    const { messageId, telegramId, title, content, attempts, ...chat } = row;
    return { messageId, telegramId, title, content, attempts, chat };
  }

  async finish(delivery: Delivery, retryAt: Date | null, telegramMessageId?: number): Promise<void> {
    const { chat, attempts, messageId } = delivery;
    if (!chat) throw new Error('Missing chat delivery');
    await this.db
      .getModel(CHAT_DELIVERIES)
      .update(
        { next_attempt_at: retryAt, telegram_message_id: telegramMessageId ?? null },
        { where: { user_id: chat.userId, member_id: chat.memberId, message_id: messageId, part: chat.part, attempts } },
      );
  }
}
