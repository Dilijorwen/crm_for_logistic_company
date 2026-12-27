/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Transaction } from '@nocobase/database';
import type NotificationManager from '@nocobase/plugin-notification-manager';
import type { Plugin } from '@nocobase/server';
import { QueryTypes } from 'sequelize';
import { mentionKey, type MentionReference, type MentionSubmission } from '../../../shared/discussionMentions';
import {
  MentionConflict,
  MentionDenied,
  NotificationUnavailable,
  type MentionDelivery,
  type StoredMentions,
} from '../../application/DiscussionMentions';
import type { RunDiscussionCommentInput } from '../../application/WriteRunDiscussionComment';
import type { DiscussionAttachmentTransaction } from '../../application/ports/DiscussionAttachmentRepository';
import { canRead, visibleRows, type RunDiscussionContext } from './DiscussionAccess';
import { DiscussionMentionDirectory, discussionUrl } from './DiscussionMentionDirectory';
import { RUN_COMMENTS_COLLECTION, RUN_COMMENT_REQUESTS, type NocoBaseRunDiscussion } from './NocoBaseRunDiscussion';

const MENTIONS = 'log_company_discussion_mentions';
const MESSAGES = 'log_company_process_messages';
const INBOX = 'notificationInAppMessages';
const TYPE = 'in-app-message';

export class DiscussionMentionDelivery implements MentionDelivery {
  readonly directory: DiscussionMentionDirectory;
  constructor(
    private readonly plugin: Plugin,
    private readonly ctx: RunDiscussionContext,
    private readonly discussion: NocoBaseRunDiscussion,
  ) {
    this.directory = new DiscussionMentionDirectory(plugin.db, ctx, discussion);
  }

  async isReplay(input: RunDiscussionCommentInput & MentionSubmission, session: DiscussionAttachmentTransaction) {
    const { db } = this.plugin;
    const transaction = session as unknown as Transaction;
    // Serialize concurrent retries before claiming pending attachments or scheduling WebSocket delivery.
    if (db.sequelize.getDialect() === 'postgres') {
      await db.sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', {
        replacements: { key: 'discussion:' + input.requestId },
        transaction,
        type: QueryTypes.SELECT,
      });
    }
    // This marker commits with the comment and notifications, but survives deletion of the comment.
    const [, firstUse] = await db.getModel(RUN_COMMENT_REQUESTS).findOrCreate({
      where: { request_id: input.requestId },
      transaction,
    });
    const existing = await db.getRepository(RUN_COMMENTS_COLLECTION).findOne({
      filter: { mention_request: input.requestId },
      fields: ['createdById', 'text', 'mention_data'],
      transaction,
    });
    if (!existing) {
      if (!firstUse) throw new MentionConflict();
      return false;
    }
    const stored = existing.get('mention_data') as StoredMentions;
    if (
      String(existing.get('createdById')) !== input.actorId ||
      existing.get('text') !== input.text ||
      input.runId !== stored.runId ||
      input.chatForwardVersion !== stored.chatForwardVersion ||
      (!input.chatForwardVersion && JSON.stringify(stored.attachmentIds) !== JSON.stringify(input.attachmentIds)) ||
      stored.refs.length !== input.mentions.length ||
      stored.refs.some(
        (ref, i) => ref.offset !== input.mentions[i].offset || mentionKey(ref) !== mentionKey(input.mentions[i]),
      )
    )
      throw new MentionConflict();
    return true;
  }

  async validate(runId: string, refs: MentionReference[], session: DiscussionAttachmentTransaction) {
    const resolved = await this.directory.resolve(runId, refs, session as unknown as Transaction);
    if (refs.some((ref) => !resolved.has(mentionKey(ref)))) throw new MentionDenied();
  }

  async assigned(runId: string, session: DiscussionAttachmentTransaction) {
    const transaction = session as unknown as Transaction;
    const number = await this.discussion.processNumber(runId, transaction);
    const ids = number ? await this.directory.members(number, transaction) : [runId];
    if (!ids.length) return [];
    const rows = await this.plugin.db.sequelize.query<{ id: string }>(
      `SELECT CAST(id AS TEXT) AS id FROM users WHERE id IN (
          SELECT manager_id FROM transport_runs WHERE id IN (:ids)
          UNION SELECT declarant_id FROM transport_runs WHERE id IN (:ids)
          UNION SELECT user_id FROM transport_run_managers WHERE transport_run_id IN (:ids)
          UNION SELECT user_id FROM transport_run_declarants WHERE transport_run_id IN (:ids)
        )`,
      { type: QueryTypes.SELECT, replacements: { ids }, transaction },
    );
    return rows.map(({ id }) => id).filter((id) => Number.isSafeInteger(Number(id)) && Number(id) > 0);
  }

  async notify(
    kind: 'mention' | 'assigned',
    requestId: string,
    recipients: string[],
    session: DiscussionAttachmentTransaction,
  ) {
    const mention = kind === 'mention';
    const name = mention ? MENTIONS : MESSAGES;
    const title = mention ? 'Упоминания в обсуждениях' : 'Обсуждения процессов';
    const content = mention ? 'Вас упомянули в обсуждении' : 'Новое сообщение в обсуждении процесса';
    const { db, app } = this.plugin;
    const transaction = session as unknown as Transaction;
    const NativeChannel = app.pm.get<NotificationManager>('notification-manager')?.channelTypes?.get(TYPE)?.Channel;
    if (!NativeChannel || !db.getCollection(INBOX)) throw new NotificationUnavailable();
    const [channel] = await db.getModel('notificationChannels').findOrCreate({
      where: { name },
      defaults: { title, notificationType: TYPE, options: {} },
      transaction,
    });
    if (channel.get('notificationType') !== TYPE) throw new NotificationUnavailable();
    const result = await new NativeChannel(app).send({
      channel: { name, notificationType: TYPE, options: {} },
      message: { title: 'Обсуждения', content, options: { discussionNotice: requestId } },
      receivers: { type: 'userId', value: recipients.map(Number) },
      transaction,
    });
    if (result.status !== 'success') throw new NotificationUnavailable();
  }

  // Only for the current reader's visible page. Never return the shared retry key.
  async unread(commentIds: string[]) {
    const result = new Map<string, string>();
    if (!commentIds.length || !this.ctx.state.currentUser?.id) return result;
    const { db } = this.plugin;
    const inbox = db.getCollection(INBOX);
    if (!inbox) return result;
    const comments = db.getCollection(RUN_COMMENTS_COLLECTION);
    const rows = await db.sequelize.query<{ comment: string; notice: string }>(
      `SELECT CAST(c.id AS TEXT) AS comment, n.id AS notice
         FROM ${inbox.getRealTableName(true)} n
         JOIN ${comments.getRealTableName(true)} c
           ON c.mention_request = n.${inbox.getRealFieldName('options', true)}->>'discussionNotice'
        WHERE n.${inbox.getRealFieldName('userId', true)} = :user
          AND n.${inbox.getRealFieldName('channelName', true)} IN (:channels)
          AND n.status = 'unread' AND c.id IN (:commentIds)`,
      {
        type: QueryTypes.SELECT,
        replacements: { user: this.ctx.state.currentUser.id, channels: [MENTIONS, MESSAGES], commentIds },
      },
    );
    for (const { comment, notice } of rows) result.set(comment, notice);
    return result;
  }

  // Persist only a neutral notification. Resolve its destination anew for the current inbox reader.
  async decorateInbox(messages: Model[]) {
    const actor = String(this.ctx.state.currentUser?.id);
    const notices = messages.filter(
      (row) => [MESSAGES, MENTIONS].includes(row.get('channelName')) && String(row.get('userId')) === actor,
    );
    const key = (row: Model) => (row.get('options') as { discussionNotice?: string } | null)?.discussionNotice;
    const keys = notices.map(key).filter((value): value is string => typeof value === 'string');
    if (!keys.length) return;
    const rows: Model[] = await this.plugin.db.getRepository(RUN_COMMENTS_COLLECTION).find({
      filter: { mention_request: { $in: keys } },
      fields: ['id', 'process_number', 'transport_run_id', 'mention_request', 'mention_data', 'text'],
    });
    const anchors = new Map<string, { runId: string; text: boolean; files: boolean } | undefined>();
    const links = new Map<string, { url: string; mentioned: boolean; number?: number }>();
    for (const row of rows) {
      const data = row.get('mention_data') as StoredMentions | null;
      if (!data) continue;
      const mentioned = data.refs.some((ref) => ref.type === 'user' && ref.id === actor);
      const number = row.get('process_number');
      const owner = number ? 'process:' + number : 'run:' + row.get('transport_run_id');
      if (!anchors.has(owner)) {
        const ids = number ? await this.directory.members(Number(number)) : [String(row.get('transport_run_id'))];
        const [visible] = ids.length
          ? await visibleRows(this.plugin.db, this.ctx, 'transport_runs', { id: { $in: ids } }, ['id'])
          : [];
        const anchor = visible && String(visible.get('id'));
        const permission = anchor && (await this.discussion.permissions(this.ctx, anchor, 'list'));
        anchors.set(
          owner,
          anchor && permission
            ? { runId: anchor, text: canRead(permission, 'text'), files: canRead(permission, 'attachment') }
            : undefined,
        );
      }
      const access = anchors.get(owner);
      if (
        access &&
        ((access.text && row.get('text')) ||
          (access.files && (data.attachmentIds.length || data.links?.length) && !mentioned))
      ) {
        links.set(String(row.get('mention_request')), {
          url: discussionUrl(access.runId, String(row.get('id'))),
          mentioned,
          number,
        });
      }
    }
    for (const row of notices) {
      const link = links.get(key(row) ?? '');
      const mention = row.get('channelName') === MENTIONS;
      const url = link && (!mention || link.mentioned) ? link.url : undefined;
      row.setDataValue('options', url ? { url } : {});
      if (url && !mention && link?.number)
        row.setDataValue('content', 'Новое сообщение в обсуждении процесса №' + link.number);
    }
  }
}
