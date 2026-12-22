/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { ChatAccessService } from '../ChatAccessService';
import { ForwardChatMessage } from '../ForwardChatMessage';
import {
  activeMember,
  attachmentRepository,
  chatMessage,
  chatRecord,
  chatRepository,
  fixedClock,
  fixedDate,
  memberRepository,
  messageRepository,
  sequentialIds,
  transactionManager,
  userDirectory,
} from './testDoubles';

const input = { sourceChatId: '100', chatId: '200', actorId: '1', messageId: '500', requestId: 'a'.repeat(32) };
function setup() {
  const original = chatMessage({ authorId: '2', authorName: 'Другой участник', messageType: 'file', text: 'Отчёт' });
  const chats = chatRepository({ findById: async (id) => chatRecord({ id }), updateLastMessageAt: vi.fn() });
  const members = memberRepository({ findMembership: async () => activeMember() });
  const messages = messageRepository({
    findById: async () => original,
    create: vi.fn().mockResolvedValue(chatMessage()),
  });
  const attachments = attachmentRepository({
    listForCopy: async () => [
      {
        id: '12',
        messageId: '500',
        fileName: 'отчёт.pdf',
        size: 150,
        mimeType: 'application/pdf',
        storageKey: 'source',
        createdAt: fixedDate,
      },
    ],
    create: vi.fn(),
  });
  const storage = { promote: vi.fn(), delete: vi.fn(), storeTemporary: vi.fn(), open: vi.fn() };
  const action = new ForwardChatMessage(
    new ChatAccessService(chats, members),
    chats,
    messages,
    attachments,
    userDirectory(),
    storage,
    { warn: vi.fn(), error: vi.fn() },
    transactionManager(),
    fixedClock(),
    sequentialIds(),
  );
  return { action, chats, messages, members, storage, original, attachments };
}

describe('ForwardChatMessage', () => {
  it('uses the authenticated sender and copies the original into an independent attachment', async () => {
    const { action, messages, storage, attachments, chats } = setup();
    await action.execute(input);
    expect(messages.create).toHaveBeenCalledWith(
      expect.objectContaining({
        authorId: '1',
        authorName: 'First user',
        chatId: '200',
        text: 'Отчёт',
        forwardedFrom: 'Другой участник',
        replyToMessageId: null,
      }),
      expect.anything(),
    );
    expect(storage.promote).toHaveBeenCalledWith('source', 'chats/200/1000/1001');
    expect(attachments.create).toHaveBeenCalledWith(
      expect.objectContaining({ storageKey: 'chats/200/1000/1001', messageId: '1000' }),
      expect.anything(),
    );
    expect(chats.updateLastMessageAt).toHaveBeenCalledWith('200', fixedDate, expect.anything());
    expect(storage.delete).not.toHaveBeenCalled();
  });
  it('keeps the first author on repeated forwarding and ignores a retried request', async () => {
    const { action, messages, original, storage } = setup();
    original.messageType = 'text';
    original.forwardedFrom = 'Первый автор';
    await action.execute(input);
    messages.findForward = async () => chatMessage();
    await action.execute(input);
    expect(messages.create).toHaveBeenCalledTimes(1);
    expect(messages.create).toHaveBeenCalledWith(
      expect.objectContaining({ forwardedFrom: 'Первый автор', messageType: 'text' }),
      expect.anything(),
    );
    expect(storage.promote).not.toHaveBeenCalled();
  });
  it.each(['100', '200'])('requires membership in %s', async (id) => {
    const { action, members, messages } = setup();
    members.findMembership = async (chatId) => (chatId === id ? null : activeMember());
    await expect(action.execute(input)).rejects.toMatchObject({ code: 'CHAT_ACCESS_DENIED' });
    expect(messages.create).not.toHaveBeenCalled();
  });
  it.each([{ deletedAt: fixedDate }, { messageType: 'system' as const }, { chatId: '300' }])(
    'does not forward deleted, system or unrelated messages',
    async (overrides) => {
      const { action, original, messages } = setup();
      Object.assign(original, overrides);
      await expect(action.execute(input)).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
      expect(messages.create).not.toHaveBeenCalled();
    },
  );
  it('rejects missing originals, the same chat and malformed requests', async () => {
    const { action, messages } = setup();
    messages.findById = async () => null;
    await expect(action.execute(input)).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' });
    await expect(action.execute({ ...input, chatId: '100' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(action.execute({ ...input, requestId: '' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(messages.create).not.toHaveBeenCalled();
  });
  it('compensates a failed copy without deleting the original', async () => {
    const { action, storage } = setup();
    storage.promote.mockRejectedValue(new Error('offline'));
    await expect(action.execute(input)).rejects.toMatchObject({ code: 'STORAGE_UPLOAD_FAILED' });
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith('chats/200/1000/1001');
  });
});
