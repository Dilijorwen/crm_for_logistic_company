/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useMessageDraft } from '@log-company/plugin-communication-ui/client';
import { App } from 'antd';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../../../entities/chat';
import { ChatView as View } from '../ChatView';

const getPlugin = vi.hoisted(() => vi.fn());
const history = vi.hoisted(() => ({ messages: [] as ChatMessage[], send: vi.fn() }));

beforeEach(() => {
  history.messages = [];
  history.send.mockReset().mockResolvedValue(undefined);
});

vi.mock('@nocobase/client', () => ({
  Plugin: class {},
  useApp: () => ({ getComponent: vi.fn(), pm: { get: getPlugin } }),
  useAPIClient: () => ({}),
  useCurrentUserContext: () => ({ data: { data: { id: 'current-user' } } }),
}));

function ChatView(props: Omit<React.ComponentProps<typeof View>, 'draft'>) {
  const draft = useMessageDraft<File>(props.chatId ?? '');
  return <View key={props.chatId} {...props} draft={draft} />;
}

vi.mock('../../../../shared/lib', () => ({
  useChatTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../../../entities/chat', () => ({
  useChatDetails: (chatId: string) => ({
    details: {
      id: chatId,
      title: 'Layout test chat',
      type: 'direct',
      unavailable: false,
    },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  useChatMessages: () => ({
    messages: history.messages,
    loading: false,
    loadingOlder: false,
    hasOlder: false,
    error: null,
    loadOlder: vi.fn(),
    send: history.send,
    remove: vi.fn(),
  }),
}));

vi.mock('../ChatHeader', () => ({
  ChatHeader: () => <div>Chat header</div>,
}));

vi.mock('../ChatFilesModal', () => ({
  ChatFilesModal: () => null,
}));

vi.mock('../AttachmentItem', () => ({ AttachmentItem: () => null }));

vi.mock('../../../../features/manage-chat-members', () => ({
  ManageMembersModal: () => null,
}));

describe('ChatView layout', () => {
  it.each(['restore', 'cancel', 'deleted'])(
    'сохраняет ответ вне загруженной страницы после смены чата (%s)',
    async (mode) => {
      const original: ChatMessage = {
        id: '9',
        chatId: 'chat-1',
        authorId: '8',
        authorName: 'Анна',
        text: 'Оригинал',
        messageType: 'text',
        createdAt: '2026-07-17T10:00:00Z',
        deletedAt: null,
        deletedById: null,
        replyToMessageId: null,
        attachments: [],
        canDelete: false,
        systemEvent: null,
      };
      const editor = (id: string) => (
        <App>
          <ChatView chatId={id} showBack={false} onBack={vi.fn()} onLeft={vi.fn()} chats={[]} onForwarded={vi.fn()} />
        </App>
      );
      history.messages = [original];
      const { container, rerender } = render(editor('chat-1'));
      fireEvent.contextMenu(screen.getByText('Оригинал'));
      fireEvent.click(await screen.findByText('Ответить'));
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Согласовано' } });
      const file = new File(['abc'], 'Счёт.pdf');
      const files = container.querySelector<HTMLInputElement>('input[type=file]');
      if (!files) throw new Error('Нет поля выбора файлов');
      fireEvent.change(files, { target: { files: [file] } });

      history.messages = [];
      rerender(editor('chat-2'));
      expect(screen.getByRole('textbox')).toHaveValue('');
      rerender(editor('chat-1'));
      const input = screen.getByRole('textbox');
      const send = screen.getByRole('button', { name: 'messages.send' });
      expect(input).toHaveValue('Согласовано');
      expect(screen.getByText(file.name)).toBeVisible();
      expect(send).toBeDisabled();
      fireEvent.click(send);
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(history.send).not.toHaveBeenCalled();

      if (mode === 'restore') {
        history.messages = [original];
        rerender(editor('chat-1'));
      } else if (mode === 'deleted') {
        history.messages = [{ ...original, deletedAt: '2026-07-17T10:01:00Z', text: null }];
        rerender(editor('chat-1'));
        expect(send).toBeDisabled();
        expect(screen.queryByText('Оригинал')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Отменить ответ' }));
      } else {
        fireEvent.keyDown(input, { key: 'Escape' });
      }
      expect(send).toBeEnabled();
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(input).toHaveValue(''));
      expect(history.send).toHaveBeenCalledOnce();
      if (mode === 'restore') expect(history.send).toHaveBeenCalledWith('Согласовано', [file], original.id);
      else expect(history.send).toHaveBeenCalledWith('Согласовано', [file]);
    },
  );

  it.each([
    { mobile: false, assistant: false },
    { mobile: false, assistant: true },
    { mobile: true, assistant: true },
  ])(
    'uses the chat width and clears the desktop launcher (mobile=$mobile, assistant=$assistant)',
    ({ mobile, assistant }) => {
      getPlugin.mockReturnValue(assistant ? {} : undefined);
      render(
        <App>
          <ChatView
            chatId="chat-1"
            showBack={mobile}
            onBack={vi.fn()}
            onLeft={vi.fn()}
            chats={[]}
            onForwarded={vi.fn()}
          />
        </App>,
      );

      const chatView = screen.getByTestId('chat-view');
      expect(chatView.style.flex).toBe('1');
      expect(chatView.style.width).toBe('100%');
      expect(chatView.style.minWidth).toBe('0');
      expect(chatView.style.minHeight).toBe('0');
      expect(chatView.style.overflow).toBe('hidden');

      for (const element of [screen.getByText('messages.empty'), screen.getByRole('textbox')]) {
        for (let parent = element.parentElement; parent && parent !== chatView; parent = parent.parentElement) {
          expect(parent.style.maxWidth).not.toMatch(/^\d+px$/);
        }
      }
      const gutter = chatView.style.getPropertyValue('--chat-gutter');
      const end = chatView.style.getPropertyValue('--chat-composer-end');
      if (assistant && !mobile) expect(parseFloat(end)).toBeGreaterThan(74);
      else expect(end).toBe(gutter);
    },
  );
});
