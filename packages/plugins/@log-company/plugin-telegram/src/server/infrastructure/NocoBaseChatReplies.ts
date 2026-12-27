/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import type { ChatReplies, ChatReply, ReplyResult } from '../application/ChatReplies';
import { chatTables, CHAT_REPLIES } from './NocoBaseChatQueue';
import type { NocoBaseChatFiles } from './NocoBaseChatFiles';
import { linkedUserHasRole } from './linkedUserAccess';

export interface ReplyTarget {
  actorId: string;
  chatId: string;
  replyToMessageId: string;
  expectedMemberId: string;
}

export interface ChatSender {
  execute(input: ReplyTarget & { text: string }, transaction: Transaction): Promise<unknown>;
}

const REPLY_DENIED = new Set([
  'CHAT_NOT_FOUND',
  'CHAT_ACCESS_DENIED',
  'CHAT_MEMBER_INACTIVE',
  'USER_NOT_FOUND',
  'MESSAGE_NOT_FOUND',
  'UNAVAILABLE_DIRECT_CHAT',
  'VALIDATION_ERROR',
]);

class ReplySkipped extends Error {
  constructor(readonly result: 'duplicate' | 'unavailable') {
    super(result);
  }
}

export class NocoBaseChatReplies implements ChatReplies {
  constructor(
    private readonly db: Database,
    private readonly sender: () => ChatSender | undefined,
    private readonly botId: () => number | undefined,
    private readonly files?: NocoBaseChatFiles,
  ) {}

  async reply(input: ChatReply): Promise<ReplyResult> {
    const sender = this.sender();
    if (!sender) return 'unavailable';
    try {
      if (input.file) {
        if (!this.files) return 'unavailable';
        // Validate before downloading. UploadChatAttachments owns the transaction and storage compensation.
        const target = await this.resolve(input);
        await this.files.upload(target, input.text, input.file, async (transaction) => {
          const current = await this.reserve(input, transaction as Transaction);
          if (
            current.actorId !== target.actorId ||
            current.expectedMemberId !== target.expectedMemberId ||
            current.replyToMessageId !== target.replyToMessageId ||
            current.chatId !== target.chatId
          )
            throw new ReplySkipped('unavailable');
        });
      } else {
        await this.db.sequelize.transaction(async (transaction) => {
          const target = await this.reserve(input, transaction);
          await sender.execute({ ...target, text: input.text }, transaction);
        });
      }
      return 'sent';
    } catch (error) {
      if (error instanceof ReplySkipped) return error.result;
      if (error instanceof Error && 'code' in error) {
        if (REPLY_DENIED.has(String(error.code))) return 'unavailable';
        if (['ATTACHMENT_TOO_LARGE', 'ATTACHMENT_TYPE_FORBIDDEN'].includes(String(error.code))) return 'invalidFile';
      }
      throw error;
    }
  }

  private async reserve(input: ChatReply, transaction: Transaction): Promise<ReplyTarget> {
    const target = await this.resolve(input, transaction);
    await this.db
      .getModel(CHAT_REPLIES)
      .create({ user_id: target.actorId, telegram_message_id: input.messageId }, { transaction });
    return target;
  }

  private async resolve(input: ChatReply, transaction?: Transaction): Promise<ReplyTarget> {
    const t = chatTables(this.db);
    const [target] = await this.db.sequelize.query<ReplyTarget>(
      `SELECT d.user_id::text AS "actorId", m.chat_id::text AS "chatId", m.id::text AS "replyToMessageId",
              d.member_id::text AS "expectedMemberId"
         FROM ${t.links} l
         JOIN ${t.deliveries} d ON d.user_id=l.${t.owner}
         JOIN ${t.messages} m ON m.id=d.message_id AND m.deleted_at IS NULL
         JOIN ${t.chats} c ON c.id=m.chat_id AND c.deleted_at IS NULL
         JOIN ${t.members} r ON r.id=d.member_id AND r.user_id=d.user_id AND r.chat_id=c.id AND r.left_at IS NULL
        WHERE l.${t.bot}=:botId AND l.${t.telegram}=:telegramId AND d.telegram_message_id=:replyTo
          AND m.created_at>=l.${t.since}
          AND ${linkedUserHasRole(this.db, t.owner, !!transaction)}
        ${transaction ? 'FOR UPDATE OF l' : ''}`,
      {
        type: QueryTypes.SELECT,
        replacements: { botId: this.botId() ?? null, telegramId: input.telegramId, replyTo: input.replyTo },
        transaction,
      },
    );
    if (!target) throw new ReplySkipped('unavailable');
    const where = { user_id: target.actorId, telegram_message_id: input.messageId };
    if (await this.db.getModel(CHAT_REPLIES).findOne({ where, transaction })) throw new ReplySkipped('duplicate');
    return target;
  }
}
