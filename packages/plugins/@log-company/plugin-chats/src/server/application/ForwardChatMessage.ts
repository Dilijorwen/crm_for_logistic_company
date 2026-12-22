/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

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

interface ForwardInput {
  sourceChatId: string;
  chatId: string;
  actorId: string;
  messageId: string;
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

  async execute({ sourceChatId, chatId, actorId, messageId, requestId }: ForwardInput): Promise<void> {
    if (sourceChatId === chatId || !/^[a-f0-9]{32}$/.test(requestId)) throw new ChatValidationError();
    const forwardKey = [actorId, chatId, messageId, requestId].join(':');
    const copies: string[] = [];
    try {
      await this.transactions.execute(async (transaction) => {
        // Lock both conversations in numeric order even when two users forward in opposite directions.
        for (const id of [sourceChatId, chatId].sort(compareIdentifiers)) {
          if (id === chatId) await this.access.requireAvailableSender(id, actorId, transaction);
          else await this.access.requireActiveMember(id, actorId, transaction);
        }
        const original = await this.messages.findById(messageId, transaction);
        if (!original || original.deletedAt || original.chatId !== sourceChatId || original.messageType === 'system') {
          throw new MessageNotFoundError();
        }
        if (await this.messages.findForward(forwardKey, transaction)) return;
        const actor = await this.users.findById(actorId, transaction);
        if (!actor) throw new ChatUserNotFoundError();
        const now = this.clock.now();
        const id = this.ids.generate();
        await this.messages.create(
          {
            id,
            chatId,
            authorId: actor.id,
            authorName: actor.name,
            text: original.text,
            messageType: original.messageType,
            forwardedFrom: original.forwardedFrom || original.authorName,
            forwardKey,
            replyToMessageId: null,
            createdAt: now,
          },
          transaction,
        );
        if (original.messageType === 'file') {
          const files = await this.attachments.listForCopy(messageId, transaction);
          validateAttachmentCount(files.length);
          for (const file of files) {
            const attachmentId = this.ids.generate();
            const storageKey = ['chats', chatId, id, attachmentId].join('/');
            await this.attachments.create(
              {
                id: attachmentId,
                messageId: id,
                storageKey,
                fileName: file.fileName,
                mimeType: file.mimeType,
                size: file.size,
                createdAt: now,
              },
              transaction,
            );
            copies.push(storageKey);
            try {
              await this.storage.promote(file.storageKey, storageKey);
            } catch (error) {
              this.logger.error('chat_forward_copy_failed', error, { chatId, messageId: id });
              throw new ChatStorageUploadError();
            }
          }
        }
        await this.chats.updateLastMessageAt(chatId, now, transaction);
      });
    } catch (error) {
      for (const key of copies) {
        try {
          await this.storage.delete(key);
        } catch (cleanupError) {
          this.logger.error('chat_forward_cleanup_failed', cleanupError, { chatId, messageId });
        }
      }
      throw error;
    }
  }
}
