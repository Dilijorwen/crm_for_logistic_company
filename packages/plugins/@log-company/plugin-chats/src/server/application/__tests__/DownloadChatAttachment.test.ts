/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it, vi } from 'vitest';
import { ChatAccessService } from '../ChatAccessService';
import { DownloadChatAttachment } from '../DownloadChatAttachment';
import {
  activeMember,
  attachmentRepository,
  chatMessage,
  chatRecord,
  chatRepository,
  memberRepository,
  messageRepository,
} from './testDoubles';

it('проверяет вложение, сообщение и участие в чате в транзакции копирования', async () => {
  const tx = Symbol();
  const attachments = attachmentRepository({
    findById: vi.fn().mockResolvedValue({ messageId: '500', storageKey: 'key' }),
  });
  const messages = messageRepository({ findById: vi.fn().mockResolvedValue(chatMessage()) });
  const chats = chatRepository({ findById: vi.fn().mockResolvedValue(chatRecord()) });
  const members = memberRepository({ findMembership: vi.fn().mockResolvedValue(activeMember()) });
  const storage = { open: vi.fn(), storeTemporary: vi.fn(), promote: vi.fn(), delete: vi.fn() };
  const download = new DownloadChatAttachment(new ChatAccessService(chats, members), attachments, messages, storage, {
    warn: vi.fn(),
    error: vi.fn(),
  });
  await download.execute('12', '1', undefined, tx);
  expect(attachments.findById).toHaveBeenCalledWith('12', tx);
  expect(messages.findById).toHaveBeenCalledWith('500', tx);
  expect(chats.findById).toHaveBeenCalledWith('100', tx);
  expect(members.findMembership).toHaveBeenCalledWith('100', '1', tx);
  expect(storage.open).toHaveBeenCalledWith('key');
  await expect(download.execute('12', '1', { memberId: '11', messageId: '500' })).rejects.toThrow();
  expect(storage.open).toHaveBeenCalledOnce();
});
