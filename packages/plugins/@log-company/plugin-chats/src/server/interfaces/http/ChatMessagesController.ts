/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import { CHAT_LIMITS } from '../../../shared/chatLimits';
import type { ChatForwardItem } from '../../../shared/chatTypes';
import { ChatValidationError } from '../../domain/chat/ChatErrors';
import type { ChatActions } from './ChatActions';
import type { ChatHttpSupport } from './ChatHttpSupport';

export class ChatMessagesController {
  constructor(
    private readonly chatActions: ChatActions,
    private readonly http: ChatHttpSupport,
  ) {}

  private readonly listMessages = async (context: Context, next: Next): Promise<void> => {
    await this.http.handle(context, async () => {
      const values = this.http.values(context);
      context.body = await this.chatActions.getMessages.execute({
        chatId: this.http.requiredId(values.chatId),
        actorId: this.http.actorId(context),
        cursor: typeof values.cursor === 'string' ? values.cursor : null,
        beforeId: this.http.optionalId(values.beforeId),
        limit: this.http.integer(values.limit, CHAT_LIMITS.defaultMessagePageSize),
        attachmentsOnly: values.attachmentsOnly === true || values.attachmentsOnly === 'true',
      });
      await next();
    });
  };

  private readonly sendMessage = async (context: Context, next: Next): Promise<void> => {
    await this.http.handle(context, async () => {
      const values = this.http.values(context);
      context.body = await this.chatActions.sendMessage.execute({
        chatId: this.http.requiredId(values.chatId),
        actorId: this.http.actorId(context),
        text: this.http.requiredString(values.text),
        replyToMessageId: values.replyToMessageId == null ? null : this.http.requiredId(values.replyToMessageId),
      });
      await next();
    });
  };

  private forwardItems(value: unknown): ChatForwardItem[] {
    if (!Array.isArray(value) || !value.length || value.length > CHAT_LIMITS.maximumSelection) {
      throw new ChatValidationError();
    }
    return value.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || !('messageId' in entry)) throw new ChatValidationError();
      const messageId = this.http.requiredId(entry.messageId);
      if ('textOnly' in entry) {
        if (entry.textOnly !== true || 'attachmentIds' in entry) throw new ChatValidationError();
        return { messageId, textOnly: true };
      }
      if (!('attachmentIds' in entry)) return { messageId };
      return { messageId, attachmentIds: this.http.identifierArray(entry.attachmentIds) };
    });
  }

  private readonly forward = async (context: Context, next: Next): Promise<void> => {
    await this.http.handle(context, async () => {
      const values = this.http.values(context);
      if (values.items !== undefined && values.messageId !== undefined) throw new ChatValidationError();
      await this.chatActions.forwardMessage.execute({
        actorId: this.http.actorId(context),
        sourceChatId: this.http.requiredId(values.sourceChatId),
        ...(context.state?.canForwardChatLinks && { canForwardLinks: context.state.canForwardChatLinks }),
        chatId: this.http.requiredId(values.chatId),
        items:
          values.items !== undefined
            ? this.forwardItems(values.items)
            : [{ messageId: this.http.requiredId(values.messageId) }],
        requestId: this.http.requiredString(values.requestId),
      });
      context.body = true;
      await next();
    });
  };

  private readonly deleteMessage = async (context: Context, next: Next): Promise<void> => {
    await this.http.handle(context, async () => {
      const values = this.http.values(context);
      await this.chatActions.deleteMessage.execute(
        this.http.requiredId(values.messageId ?? values.id),
        this.http.actorId(context),
      );
      context.body = true;
      await next();
    });
  };

  private readonly markRead = async (context: Context, next: Next): Promise<void> => {
    await this.http.handle(context, async () => {
      const values = this.http.values(context);
      await this.chatActions.markRead.execute(
        this.http.requiredId(values.chatId),
        this.http.actorId(context),
        this.http.optionalId(values.messageId),
      );
      context.body = true;
      await next();
    });
  };

  readonly actions = {
    list: this.listMessages,
    send: this.sendMessage,
    forward: this.forward,
    delete: this.deleteMessage,
    markRead: this.markRead,
  };
}
