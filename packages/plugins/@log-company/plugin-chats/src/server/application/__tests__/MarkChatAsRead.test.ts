/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it } from 'vitest';
import type { ChatMemberDto } from '../dto/ChatDto';
import { ChatAccessService } from '../ChatAccessService';
import { MarkChatAsRead } from '../MarkChatAsRead';
import {
  chatMessage,
  chatRecord,
  chatRepository,
  fixedClock,
  fixedDate,
  memberRepository,
  messageRepository,
  transactionManager,
} from './testDoubles';
import { ChatValidationError } from '../../domain/chat/ChatErrors';

const activeMember: ChatMemberDto = {
  id: '10',
  userId: '1',
  memberName: 'First user',
  role: 'member',
  joinedAt: fixedDate,
  leftAt: null,
  lastReadAt: null,
  isMuted: false,
  deleted: false,
};

describe('MarkChatAsRead', () => {
  it('only acknowledges the received message in this chat, even if newer messages have arrived', async () => {
    const updates: Date[] = [];
    const createdAt = new Date(fixedDate.getTime() - 1000);
    const chats = chatRepository({ findById: async () => chatRecord() });
    const members = memberRepository({
      findMembership: async () => activeMember,
      markRead: async (_, __, date) => {
        updates.push(date);
      },
    });
    const messages = messageRepository({
      findById: async (id) =>
        chatMessage({ id, createdAt: createdAt.toISOString(), chatId: id === '500' ? '100' : '101' }),
    });
    const action = new MarkChatAsRead(
      new ChatAccessService(chats, members),
      members,
      transactionManager(),
      fixedClock(),
      messages,
    );
    await action.execute('100', '1', '500');
    expect(updates).toEqual([createdAt]);
    await expect(action.execute('100', '1', '501')).rejects.toBeInstanceOf(ChatValidationError);
    expect(updates).toHaveLength(1);
  });

  it('updates only the current user membership', async () => {
    const updates: Array<{ chatId: string; userId: string }> = [];
    const chats = chatRepository({ findById: async () => chatRecord() });
    const members = memberRepository({
      findMembership: async () => activeMember,
      markRead: async (chatId, userId) => {
        updates.push({ chatId, userId });
      },
    });
    const action = new MarkChatAsRead(
      new ChatAccessService(chats, members),
      members,
      transactionManager(),
      fixedClock(),
      messageRepository(),
    );

    await action.execute('100', '1');

    expect(updates).toEqual([{ chatId: '100', userId: '1' }]);
  });
});
