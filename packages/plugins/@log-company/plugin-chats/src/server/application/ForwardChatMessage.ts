/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ChatForwardItem } from '../../shared/chatTypes';
import { CHAT_LIMITS } from '../../shared/chatLimits';
import type { ChatAttachmentRecord } from './ports/ChatAttachmentRepository';
import type { TransactionContext } from './ports/TransactionManager';
import { compareIdentifiers } from '../../shared/compareIdentifiers';
import { validateAttachmentCount } from '../domain/attachments/AttachmentPolicy';
import {
  ChatStorageUploadError,
  ChatUserNotFoundError,
  ChatValidationError,
  MessageNotFoundError,
} from '../domain/chat/ChatErrors';
import type { ChatAccessService } from './ChatAccessService';
import type { ChatAttachmentRepository } from './ports/ChatAttachmentRepository';
import type { ChatLogger } from './ports/ChatLogger';
import type { ChatMessageRepository } from './ports/ChatMessageRepository';
import type { ChatRepository } from './ports/ChatRepository';
import type { ChatStorage } from './ports/ChatStorage';
import type { Clock } from './ports/Clock';
import type { IdGenerator } from './ports/IdGenerator';
import type { TransactionManager } from './ports/TransactionManager';
import type { UserDirectory } from './ports/UserDirectory';
import { resolveMessageCommit } from './resolveMessageCommit';

interface ForwardInput {
  sourceChatId: string;
  chatId: string;
  actorId: string;
  items: ChatForwardItem[];
  requestId: string;
}

export class ForwardChatMessage {
  constructor(
    private readonly access: ChatAccessService,
    private readonly chats: ChatRepository,
    private readonly messages: ChatMessageRepository,
    private readonly attachments: ChatAttachmentRepository,
    private readonly users: UserDirectory,
    private readonly storage: ChatStorage,
    private readonly logger: ChatLogger,
    private readonly transactions: TransactionManager,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute({ sourceChatId, chatId, actorId, items, requestId }: ForwardInput): Promise<void> {
    if (sourceChatId === chatId || !/^[a-f0-9]{32}$/.test(requestId)) throw new ChatValidationError();
    if (
      !items.length ||
      items.length > CHAT_LIMITS.maximumSelection ||
      new Set(items.map((item) => item.messageId)).size !== items.length
    )
      throw new ChatValidationError();
    const copies: string[] = [];
    let pendingMessageId: string | undefined;
    try {
      await this.transactions.execute(async (transaction) => {
        // Lock both conversations in numeric order even when two users forward in opposite directions.
        for (const id of [sourceChatId, chatId].sort(compareIdentifiers)) {
          if (id === chatId) await this.access.requireAvailableSender(id, actorId, transaction);
          else await this.access.requireActiveMember(id, actorId, transaction);
        }
        const actor = await this.users.findById(actorId, transaction);
        if (!actor) throw new ChatUserNotFoundError();
        const now = this.clock.now();
        let size = 0;
        let lastCreatedId: string | undefined;
        for (const { messageId, attachmentIds } of items) {
          const original = await this.messages.findById(messageId, transaction);
          if (
            !original ||
            original.deletedAt ||
            original.chatId !== sourceChatId ||
            original.messageType === 'system'
          ) {
            throw new MessageNotFoundError();
          }
          const forwardKey = [actorId, chatId, messageId, requestId].join(':');
          if (await this.messages.findForward(forwardKey, transaction)) continue;
          let files: ChatAttachmentRecord[] = [];
          if (original.messageType === 'file') {
            files = await this.attachments.listForCopy(messageId, transaction);
            if (attachmentIds) {
              files = files.filter((file) => attachmentIds.includes(file.id));
              if (files.length !== attachmentIds.length) throw new ChatValidationError();
            }
            validateAttachmentCount(files.length);
            size += files.reduce((total, file) => total + file.size, 0);
            if (size > CHAT_LIMITS.maximumSelectionBytes || copies.length + files.length > CHAT_LIMITS.maximumSelection)
              throw new ChatValidationError();
          } else if (attachmentIds) throw new ChatValidationError();

          const id = this.ids.generate();
          await this.messages.create(
            {
              id,
              chatId,
              authorId: actor.id,
              authorName: actor.name,
              text: attachmentIds ? null : original.text,
              messageType: original.messageType,
              forwardedFrom: original.forwardedFrom || original.authorName,
              forwardKey,
              replyToMessageId: null,
              createdAt: now,
            },
            transaction,
          );
          for (const file of files) {
            await this.copyFile(file, chatId, id, now, transaction, copies);
          }
          lastCreatedId = id;
        }
        if (lastCreatedId) await this.chats.updateLastMessageAt(chatId, now, transaction);
        pendingMessageId = lastCreatedId;
      });
    } catch (error) {
      if (pendingMessageId) {
        const status = await resolveMessageCommit(
          chatId,
          pendingMessageId,
          this.transactions,
          this.chats,
          this.messages,
          this.logger,
        );
        if (status === 'committed') return;
        if (status === 'unknown') throw error;
      }
      for (const key of copies) {
        try {
          await this.storage.delete(key);
        } catch (cleanupError) {
          this.logger.error('chat_forward_cleanup_failed', cleanupError, { chatId, sourceChatId });
        }
      }
      throw error;
    }
  }

  private async copyFile(
    file: ChatAttachmentRecord,
    chatId: string,
    messageId: string,
    createdAt: Date,
    transaction: TransactionContext,
    copies: string[],
  ) {
    const id = this.ids.generate();
    const storageKey = ['chats', chatId, messageId, id].join('/');
    const { fileName, mimeType, size } = file;
    await this.attachments.create({ id, messageId, storageKey, fileName, mimeType, size, createdAt }, transaction);
    copies.push(storageKey);
    try {
      await this.storage.promote(file.storageKey, storageKey);
    } catch (error) {
      this.logger.error('chat_forward_copy_failed', error, { chatId, messageId });
      throw new ChatStorageUploadError();
    }
  }
}
