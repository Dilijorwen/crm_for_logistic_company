/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ChatMessage } from '../../../entities/chat';
import type { ChatQuote } from '../../../../shared/chatTypes';

export { ConversationQuote as MessageQuote } from '@log-company/plugin-communication-ui/client';

export function messageQuote(message: ChatMessage): ChatQuote {
  return {
    authorId: message.authorId,
    authorName: message.authorName,
    text: message.text || message.attachments[0]?.fileName || null,
    deleted: Boolean(message.deletedAt),
  };
}
