/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../../../entities/chat';
import { useChatSelection } from '../../model/useChatSelection';
import { MessageItem } from '../MessageItem';
import { ChatFilesModal } from '../ChatFilesModal';
import { SelectionBar } from '../SelectionBar';
import { ForwardMessageModal } from '../ForwardMessageModal';

const { api, download } = vi.hoisted(() => ({ api: { request: vi.fn() }, download: vi.fn() }));
const { request } = api;
vi.mock('@nocobase/client', () => ({ useAPIClient: () => api }));
vi.mock('@nocobase/plugin-file-manager/client', () => ({ filePreviewTypes: {} }));
vi.mock('../../../../shared/lib', () => ({ useChatTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../entities/chat', async () => ({
  ...(await import('../../../../entities/chat/ui/ChatAvatar')),
  ...(await import('../../../../entities/chat/api/messagesApi')),
  useAttachmentPreview: () => ({}),
  attachmentPreviewKind: () => null,
  formatFileSize: () => '1 КБ',
  dispatchChatRefresh: vi.fn(),
  downloadChatAttachments: download,
  errorMessage: () => 'Ошибка',
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const plain: ChatMessage = {
  id: '9',
  authorId: '2',
  authorName: 'Анна',
  chatId: '7',
  text: 'Привет',
  canDelete: false,
  attachments: [],
  createdAt: '2026-07-17T10:00:00Z',
  deletedAt: null,
  deletedById: null,
  replyToMessageId: null,
  systemEvent: null,
  messageType: 'text',
};
const files = ['a.txt', 'b.txt'].map((fileName, i) => ({
  id: String(i + 1),
  fileName,
  mimeType: 'text/plain',
  size: 1,
}));
const documentMessage: ChatMessage = { ...plain, id: '10', text: 'Подпись', messageType: 'file', attachments: files };

function TestChat({ messages = [plain, documentMessage] }: { messages?: ChatMessage[] }) {
  const selection = useChatSelection(messages);
  return (
    <>
      {messages.map((item) => (
        <MessageItem
          key={item.id}
          message={item}
          isGroup={false}
          currentUserId="1"
          selection={selection}
          onDelete={vi.fn()}
        />
      ))}
      <SelectionBar selection={selection} />
      {selection.forward.length ? (
        <ForwardMessageModal
          source={selection.forward}
          onForwarded={vi.fn()}
          currentUserId="1"
          onClose={selection.closeForward}
          chats={[
            {
              id: '8',
              title: 'Терминал',
              type: 'group',
              unavailable: false,
              lastMessage: null,
              unreadCount: 0,
              updatedAt: plain.createdAt,
            },
          ]}
        />
      ) : null}
    </>
  );
}

it('downloads a single file through the context menu without a separate button', async () => {
  render(
    <App>
      <TestChat />
    </App>,
  );
  expect(screen.queryByRole('button', { name: /Скачать/ })).toBeNull();
  fireEvent.contextMenu(screen.getByText('b.txt'));
  fireEvent.click(await screen.findByText('Скачать'));
  await waitFor(() => expect(download).toHaveBeenCalledWith(expect.anything(), [files[1]]));
});

it('drops an attachment and its pending forward when polling reports a deletion in the open files view', async () => {
  request.mockResolvedValueOnce({ data: { items: [documentMessage], nextCursor: null } });
  const view = (history: ChatMessage[]) => (
    <App>
      <ChatFilesModal
        chatId="7"
        history={history}
        chats={[]}
        currentUserId="1"
        onClose={vi.fn()}
        onForwarded={vi.fn()}
      />
    </App>
  );
  const { rerender } = render(view([]));
  fireEvent.contextMenu(await screen.findByText('b.txt'));
  fireEvent.click(await screen.findByText('Переслать файл'));
  expect(await screen.findByText('Переслать выбранное')).toBeTruthy();
  rerender(view([{ ...documentMessage, deletedAt: plain.createdAt, text: null, attachments: [] }]));
  expect(screen.queryByText('Переслать выбранное')).toBeNull();
  expect(screen.queryByText('b.txt')).toBeNull();
  expect(screen.getByText('Вложений пока нет')).toBeTruthy();
});

it.each([
  {
    reason: 'deleted message',
    replacement: { ...documentMessage, deletedAt: plain.createdAt, text: null, attachments: [] },
  },
  { reason: 'missing attachment', replacement: { ...documentMessage, attachments: [files[0]] } },
])(
  'closes the forward dialog instead of silently forwarding an incomplete selection: $reason',
  async ({ replacement }) => {
    const view = (messages: ChatMessage[]) => (
      <App>
        <TestChat messages={messages} />
      </App>
    );
    const { rerender } = render(view([plain, documentMessage]));
    fireEvent.click(screen.getByRole('button', { name: 'Действия с файлом b.txt' }));
    fireEvent.click(await screen.findByText('Выбрать файл'));
    fireEvent.click(screen.getByText('Привет'));
    fireEvent.click(screen.getByRole('button', { name: 'Переслать' }));
    fireEvent.click(await screen.findByText('Терминал'));
    rerender(view([{ ...plain }, { ...documentMessage }]));
    expect(screen.getByRole('dialog')).toBeTruthy();
    rerender(view([plain, replacement]));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Выбрано: 1')).toBeTruthy();
    rerender(view([plain, documentMessage]));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Выбрано: 1')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  },
);

it('forwards only the selected attachment and the earlier message in conversation order', async () => {
  render(
    <App>
      <TestChat />
    </App>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Действия с файлом b.txt' }));
  fireEvent.click(await screen.findByText('Выбрать файл'));
  fireEvent.click(screen.getByText('Привет'));
  expect(screen.getByText('Выбрано: 2')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Переслать' }));
  fireEvent.click(await screen.findByText('Терминал'));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Переслать' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'chatMessages:forward',
        data: {
          chatId: '8',
          sourceChatId: '7',
          requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
          items: [{ messageId: '9' }, { messageId: '10', attachmentIds: ['2'] }],
        },
      }),
    ),
  );
});
