/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { QueryTypes } from 'sequelize';
import type { Plugin } from '@nocobase/server';
import type {
  ChatTextRow,
  SourceAttachment,
  SourceRepository,
  SavedSource,
  StoredLink,
  FileReference,
  Origin,
} from '../../../application/DiscussionForwards';
import type { TransactionContext } from '../../../application/ports/TransactionManager';
import { NocoBaseTransactionManager } from '../../nocobase/NocoBaseTransactionManager';

export class NocoBaseSourceRepository implements SourceRepository {
  constructor(private readonly plugin: Plugin) {}

  async texts(chatId: string, ids: string[], tx?: TransactionContext) {
    return this.plugin.db.sequelize.query<ChatTextRow>(
      `SELECT m.id::text AS id, m.author_name AS "authorName", m.forwarded_from AS "forwardedFrom", m.text, m.message_type AS "messageType",
         EXISTS(SELECT 1 FROM chat_message_links l WHERE l.message_id=m.id) AS "linkedFiles",
         EXISTS(SELECT 1 FROM chat_message_sources s WHERE s.message_id=m.id AND s.source_kind <> 'file') AS discussion
       FROM chat_messages m
       WHERE m.chat_id=:chatId AND m.deleted_at IS NULL AND m.id IN (:ids)
       ORDER BY m.created_at,m.id ${tx ? 'FOR SHARE OF m' : ''}`,
      {
        type: QueryTypes.SELECT,
        replacements: { chatId, ids },
        transaction: NocoBaseTransactionManager.asTransaction(tx),
      },
    );
  }

  async previous(key: string, tx: TransactionContext) {
    const [row] = await this.plugin.db.sequelize.query<Origin & { version: string }>(
      'SELECT message_id::text AS "messageId", source_kind AS kind, source_id::text AS id, version FROM chat_message_sources WHERE request_key=:key',
      { type: QueryTypes.SELECT, replacements: { key }, transaction: NocoBaseTransactionManager.asTransaction(tx) },
    );
    return row;
  }

  async save(source: Origin & { messageId: string }, key: string, version: string, tx: TransactionContext) {
    await this.plugin.db.sequelize.query(
      'INSERT INTO chat_message_sources (message_id,source_kind,source_id,request_key,version) VALUES (:messageId,:kind,:id,:key,:version)',
      { replacements: { ...source, key, version }, transaction: NocoBaseTransactionManager.asTransaction(tx) },
    );
  }

  async saveLinks(messageId: string, files: FileReference[], tx: TransactionContext) {
    await this.plugin.db.sequelize.getQueryInterface().bulkInsert(
      'chat_message_links',
      files.map((file, position) => ({
        message_id: messageId,
        position,
        kind: file.kind,
        owner_id: file.ownerId,
        file_id: file.fileId,
        company_id: file.companyId ?? null,
        fingerprint: file.fingerprint,
      })),
      { transaction: NocoBaseTransactionManager.asTransaction(tx) },
    );
  }

  async attachments(ids: string[], tx?: TransactionContext) {
    return this.plugin.db.sequelize.query<SourceAttachment>(
      `SELECT message_id::text AS "messageId", id::text AS id, file_name AS "fileName", size::integer AS size
       FROM chat_message_attachments WHERE message_id IN (:ids) ORDER BY created_at,id ${tx ? 'FOR SHARE' : ''}`,
      { type: QueryTypes.SELECT, replacements: { ids }, transaction: NocoBaseTransactionManager.asTransaction(tx) },
    );
  }

  async links(chatId: string, ids: string[], tx?: TransactionContext) {
    const rows = await this.plugin.db.sequelize.query<StoredLink>(
      `SELECT l.message_id::text AS "messageId", l.position,l.kind,l.owner_id::text AS "ownerId",
      l.file_id::text AS "fileId",l.company_id::text AS "companyId",l.fingerprint
      FROM chat_message_links l JOIN chat_messages m ON m.id=l.message_id
      WHERE m.chat_id=:chatId AND m.deleted_at IS NULL AND l.message_id IN (:ids) ORDER BY l.message_id,l.position ${
        tx ? 'FOR SHARE OF l' : ''
      }`,
      {
        type: QueryTypes.SELECT,
        replacements: { chatId, ids },
        transaction: NocoBaseTransactionManager.asTransaction(tx),
      },
    );
    return rows.map(({ companyId, ...row }) => ({ ...row, ...(companyId ? { companyId } : {}) }));
  }

  async list(chatId: string, ids: string[]) {
    return this.plugin.db.sequelize.query<SavedSource>(
      'SELECT s.message_id::text AS "messageId", s.source_kind AS kind, s.source_id::text AS id FROM chat_message_sources s ' +
        "JOIN chat_messages m ON m.id=s.message_id WHERE s.source_kind <> 'file' AND m.chat_id=:chatId AND m.deleted_at IS NULL AND s.message_id IN (:ids)",
      { type: QueryTypes.SELECT, replacements: { chatId, ids } },
    );
  }
}
