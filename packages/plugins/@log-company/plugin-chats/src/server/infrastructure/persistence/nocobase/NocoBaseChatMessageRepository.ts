/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import type { ChatMessageDto } from '../../../application/dto/ChatDto';
import type {
  ChatMessageRepository,
  CreateChatMessageInput,
  MessageCursor,
} from '../../../application/ports/ChatMessageRepository';
import type { TransactionContext } from '../../../application/ports/TransactionManager';
import { parseSystemMessage } from '../../../domain/chat/SystemMessage';
import type { ChatMessageType } from '../../../domain/chat/ChatTypes';
import { NocoBaseTransactionManager } from '../../nocobase/NocoBaseTransactionManager';

interface MessageRow {
  id: string | number | bigint;
  chat_id: string | number | bigint;
  author_id: string | number | bigint | null;
  author_name: string;
  forwarded_from: string | null;
  discussion?: boolean;
  link_count?: number;
  quoted_id?: string | null;
  quoted_name?: string;
  quoted_text?: string | null;
  quoted_deleted?: boolean;
  text: string | null;
  message_type: ChatMessageType;
  reply_to_message_id: string | number | bigint | null;
  created_at: Date | string;
  deleted_at: Date | string | null;
  deleted_by_id: string | number | bigint | null;
}

const origins = `exists(select 1 from chat_message_sources s where s.message_id=m.id and s.source_kind <> 'file') as discussion,
 (select count(*)::int from chat_message_links l where l.message_id=m.id) as link_count`;

export class NocoBaseChatMessageRepository implements ChatMessageRepository {
  constructor(private readonly plugin: Plugin) {}

  async create(input: CreateChatMessageInput, transaction: TransactionContext): Promise<ChatMessageDto> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        insert into chat_messages
          (id, chat_id, author_id, author_name, text, message_type, reply_to_message_id, created_at, forwarded_from, forward_key)
        values
          (:id, :chatId, :authorId, :authorName, :text, :messageType, :replyToMessageId, :createdAt, :forwardedFrom, :forwardKey)
        returning *
      `,
      {
        replacements: { ...input, forwardedFrom: input.forwardedFrom ?? null, forwardKey: input.forwardKey ?? null },
        transaction: NocoBaseTransactionManager.asTransaction(transaction),
      },
    )) as unknown as [MessageRow[], unknown];
    if (input.copyOriginFrom) {
      await this.plugin.db.sequelize.query(
        'INSERT INTO chat_message_sources (message_id,source_kind,source_id) SELECT :id,source_kind,source_id FROM chat_message_sources WHERE message_id=:original',
        {
          replacements: { id: input.id, original: input.copyOriginFrom },
          transaction: NocoBaseTransactionManager.asTransaction(transaction),
        },
      );
    }
    if (input.copyLinksFrom) {
      await this.plugin.db.sequelize.query(
        `INSERT INTO chat_message_links (message_id,position,kind,owner_id,file_id,company_id,fingerprint)
        SELECT :id,position,kind,owner_id,file_id,company_id,fingerprint FROM chat_message_links WHERE message_id=:original`,
        {
          replacements: { id: input.id, original: input.copyLinksFrom },
          transaction: NocoBaseTransactionManager.asTransaction(transaction),
        },
      );
    }
    if (input.messageType !== 'system') {
      NocoBaseTransactionManager.asTransaction(transaction)?.afterCommit(() => {
        this.plugin.app.emit('log-company:chatMessageCreated', input.id);
      });
    }
    return this.mapMessage(rows[0], input.authorId);
  }

  async findById(messageId: string, transaction?: TransactionContext): Promise<ChatMessageDto | null> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select m.*, ${origins} from chat_messages m where m.id = :messageId limit 1 ${transaction ? 'for update' : ''}`,
      {
        replacements: { messageId },
        transaction: NocoBaseTransactionManager.asTransaction(transaction),
      },
    )) as unknown as [MessageRow[], unknown];
    return rows[0] ? this.mapMessage(rows[0], null) : null;
  }

  async findForwardKeys(chatId: string, prefix: string, legacyKeys: string[], transaction: TransactionContext) {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select forward_key from chat_messages
       where chat_id = :chatId and forward_key is not null
         and (forward_key like :pattern or forward_key in (:legacyKeys))`,
      {
        replacements: { chatId, pattern: prefix + '%', legacyKeys },
        transaction: NocoBaseTransactionManager.asTransaction(transaction),
      },
    )) as unknown as [{ forward_key: string }[], unknown];
    return rows.map(({ forward_key }) => forward_key);
  }

  async list(
    chatId: string,
    cursor: MessageCursor | null,
    limit: number,
    actorId: string,
    attachmentsOnly = false,
  ): Promise<ChatMessageDto[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        select m.*, ${origins}, q.author_id::text as quoted_id, q.author_name as quoted_name,
          q.deleted_at is not null as quoted_deleted,
          case when q.deleted_at is null then coalesce(left(q.text, 200),
            (select file_name from chat_message_attachments where message_id = q.id order by id limit 1))
          end as quoted_text
        from chat_messages m
        left join chat_messages q on q.id = m.reply_to_message_id and q.chat_id = m.chat_id
          and q.message_type <> 'system' and m.deleted_at is null
        where m.chat_id = :chatId
          and (not :attachmentsOnly or (m.deleted_at is null and (exists
            (select 1 from chat_message_attachments a where a.message_id = m.id)
            or exists(select 1 from chat_message_links l where l.message_id=m.id))))
          and (
            :cursorCreatedAt::timestamptz is null
            or (m.created_at, m.id) < (:cursorCreatedAt::timestamptz, :cursorId::bigint)
          )
        order by m.created_at desc, m.id desc
        limit :limit
      `,
      {
        replacements: {
          chatId,
          attachmentsOnly,
          cursorCreatedAt: cursor?.createdAt || null,
          cursorId: cursor?.id || null,
          limit,
        },
      },
    )) as unknown as [MessageRow[], unknown];
    return rows.map((row) => this.mapMessage(row, actorId));
  }

  async softDelete(
    messageId: string,
    actorId: string,
    deletedAt: Date,
    transaction: TransactionContext,
  ): Promise<void> {
    await this.plugin.db.sequelize.query(
      `
        update chat_messages
        set deleted_at = :deletedAt, deleted_by_id = :actorId
        where id = :messageId and deleted_at is null
      `,
      {
        replacements: { messageId, actorId, deletedAt },
        transaction: NocoBaseTransactionManager.asTransaction(transaction),
      },
    );
  }

  async anonymizeUser(userId: string, transaction: TransactionContext): Promise<void> {
    await this.plugin.db.sequelize.query(
      `
        update chat_messages
        set
          author_id = case when author_id = :userId then null else author_id end,
          deleted_by_id = case when deleted_by_id = :userId then null else deleted_by_id end
        where author_id = :userId or deleted_by_id = :userId
      `,
      {
        replacements: { userId },
        transaction: NocoBaseTransactionManager.asTransaction(transaction),
      },
    );
  }

  private mapMessage(row: MessageRow, actorId: string | null): ChatMessageDto {
    const deleted = Boolean(row.deleted_at);
    const authorId = row.author_id == null ? null : String(row.author_id);
    return {
      id: String(row.id),
      chatId: String(row.chat_id),
      authorId,
      authorName: row.author_name,
      forwardedFrom: deleted ? null : row.forwarded_from,
      ...(!deleted && row.link_count && { links: Array.from({ length: row.link_count }, () => ({})) }),
      ...(!deleted && row.discussion && { discussion: {} }),
      reply:
        row.quoted_name && !deleted
          ? {
              authorId: row.quoted_id ?? null,
              authorName: row.quoted_name,
              text: row.quoted_deleted ? null : row.quoted_text ?? null,
              deleted: Boolean(row.quoted_deleted),
            }
          : null,
      text: deleted || row.message_type === 'system' ? null : row.text,
      messageType: row.message_type,
      systemEvent: deleted || row.message_type !== 'system' ? null : parseSystemMessage(row.text),
      replyToMessageId: row.reply_to_message_id == null ? null : String(row.reply_to_message_id),
      createdAt: row.created_at,
      deletedAt: row.deleted_at,
      deletedById: row.deleted_by_id == null ? null : String(row.deleted_by_id),
      attachments: [],
      canDelete: !deleted && Boolean(actorId && authorId === actorId),
    };
  }
}
