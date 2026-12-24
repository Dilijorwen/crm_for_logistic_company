/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ChatLogger } from './ports/ChatLogger';
import type { ChatMessageRepository } from './ports/ChatMessageRepository';
import type { ChatRepository } from './ports/ChatRepository';
import type { TransactionManager } from './ports/TransactionManager';

export async function resolveMessageCommit(
  chatId: string,
  messageId: string,
  transactions: TransactionManager,
  chats: ChatRepository,
  messages: ChatMessageRepository,
  logger: ChatLogger,
): Promise<'committed' | 'aborted' | 'unknown'> {
  try {
    const outcome = await transactions.execute(async (transaction) => {
      // Reacquire the sender's chat lock before checking the new ID. A lost COMMIT response can precede the commit.
      if (!(await chats.findById(chatId, transaction))) return 'unknown';
      const message = await messages.findById(messageId, transaction);
      if (!message) return 'aborted';
      return message.chatId === chatId ? 'committed' : 'unknown';
    });
    if (outcome !== 'unknown') {
      if (outcome === 'committed') logger.warn('chat_message_commit_recovered', { chatId, messageId });
      return outcome;
    }
  } catch (error) {
    logger.error('chat_message_commit_check_failed', error, { chatId, messageId });
  }
  logger.warn('chat_message_commit_unknown', { chatId, messageId });
  return 'unknown';
}
