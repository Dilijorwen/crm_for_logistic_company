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
import type { CreateChatMessageInput } from '../ports/ChatMessageRepository';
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

const input = {
  sourceChatId: '100',
  chatId: '200',
  actorId: '1',
  items: [{ messageId: '500' }],
  requestId: 'a'.repeat(32),
};
function setup(transactions = transactionManager()) {
  const original = chatMessage({ authorId: '2', authorName: 'Другой участник', messageType: 'file', text: 'Отчёт' });
  const chats = chatRepository({ findById: async (id) => chatRecord({ id }), updateLastMessageAt: vi.fn() });
  const members = memberRepository({ findMembership: async () => activeMember() });
  const savedKeys: string[] = [];
  const messages = messageRepository({
    findById: async () => original,
    findForwardKeys: async () => [...savedKeys],
    create: vi.fn(async (item: CreateChatMessageInput) => {
      if (item.forwardKey) savedKeys.push(item.forwardKey);
      return chatMessage();
    }),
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
  const logger = { warn: vi.fn(), error: vi.fn() };
  const action = new ForwardChatMessage(
    new ChatAccessService(chats, members),
    chats,
    messages,
    attachments,
    userDirectory(),
    storage,
    logger,
    transactions,
    fixedClock(),
    sequentialIds(),
  );
  return { action, chats, messages, members, storage, original, attachments, logger };
}

describe('ForwardChatMessage', () => {
  it('проверяет право на ссылку в той же транзакции, что и запись в чат', async () => {
    const tx = Symbol();
    const { action, messages } = setup({ execute: (work) => work(tx) });
    messages.findById = async () => chatMessage({ links: [{}] });
    const canForwardLinks = vi.fn().mockResolvedValue(true);
    await action.execute({ ...input, canForwardLinks });
    expect(canForwardLinks).toHaveBeenCalledWith(input.sourceChatId, '500', 1, tx);
    expect(messages.create).toHaveBeenCalledWith(expect.objectContaining({ copyLinksFrom: '500' }), tx);
    canForwardLinks.mockResolvedValue(false);
    await expect(action.execute({ ...input, canForwardLinks })).rejects.toThrow();
    expect(messages.create).toHaveBeenCalledOnce();
  });
  it('keeps message order and copies only requested files without their caption', async () => {
    const { action, messages, original, attachments, storage, chats } = setup();
    messages.findById = async (id) =>
      id === '499' ? chatMessage({ id, text: 'Первое', messageType: 'text' }) : original;
    const list = attachments.listForCopy;
    attachments.listForCopy = async (id, tx) => {
      const [file] = await list(id, tx);
      return [file, { ...file, id: '13', storageKey: 'second' }];
    };
    const batch = { ...input, items: [{ messageId: '499' }, { messageId: '500', attachmentIds: ['13'] }] };
    await action.execute(batch);
    expect(messages.create).toHaveBeenNthCalledWith(1, expect.objectContaining({ text: 'Первое' }), expect.anything());
    expect(messages.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ text: null, messageType: 'file' }),
      expect.anything(),
    );
    expect(storage.promote).toHaveBeenCalledTimes(1);
    expect(storage.promote).toHaveBeenCalledWith('second', expect.any(String));
    await action.execute(batch);
    expect(messages.create).toHaveBeenCalledTimes(2);
    expect(chats.updateLastMessageAt).toHaveBeenCalledTimes(1);
  });
  it.each([[], ['13'], ['12', '12']].map((attachmentIds) => ({ attachmentIds })))(
    'rejects empty, unrelated and duplicate file IDs: $attachmentIds',
    async ({ attachmentIds }) => {
      const { action, messages, storage } = setup();
      await expect(action.execute({ ...input, items: [{ messageId: '500', attachmentIds }] })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      expect(messages.create).not.toHaveBeenCalled();
      expect(storage.promote).not.toHaveBeenCalled();
    },
  );
  it('cleans up earlier copies when the second message fails', async () => {
    const { action, storage, chats } = setup();
    storage.promote.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));
    await expect(
      action.execute({ ...input, items: [{ messageId: '500' }, { messageId: '501' }] }),
    ).rejects.toMatchObject({ code: 'STORAGE_UPLOAD_FAILED' });
    expect(storage.delete).toHaveBeenCalledTimes(2);
    expect(storage.delete).toHaveBeenCalledWith('chats/200/1000/1001');
    expect(chats.updateLastMessageAt).not.toHaveBeenCalled();
  });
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

  it.each(['aborted', 'unknown'])('only removes copied files on a confirmed rollback: %s', async (status) => {
    let first = true;
    const { action, storage, messages, original, logger } = setup({
      async execute(work) {
        if (first) {
          first = false;
          await work({});
          throw new Error('commit failed');
        }
        if (status === 'unknown') throw new Error('database offline');
        return work({});
      },
    });
    messages.findById = async (id) => (id === '500' ? original : null);
    await expect(action.execute(input)).rejects.toThrow('commit failed');
    if (status === 'aborted') {
      expect(storage.delete).toHaveBeenCalledWith('chats/200/1000/1001');
    } else {
      expect(storage.delete).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'chat_message_commit_unknown',
        expect.objectContaining({ chatId: '200', messageId: '1000' }),
      );
    }
  });
});
