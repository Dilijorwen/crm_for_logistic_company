/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { SystemMessageEvent } from '../domain/chat/ChatTypes';
import { serializeSystemMessage } from '../domain/chat/SystemMessage';
import type { CreateChatMessageInput } from './ports/ChatMessageRepository';
import type { ChatUser } from './ports/UserDirectory';

export function systemMessage(
  id: string,
  chatId: string,
  actor: ChatUser,
  createdAt: Date,
  event: Omit<SystemMessageEvent, 'actorName'>,
): CreateChatMessageInput {
  return {
    id,
    chatId,
    authorId: actor.id,
    authorName: actor.name,
    text: serializeSystemMessage({
      key: event.key,
      actorName: actor.name,
      subjectName: event.subjectName,
      title: event.title,
    }),
    messageType: 'system',
    replyToMessageId: null,
    createdAt,
  };
}
