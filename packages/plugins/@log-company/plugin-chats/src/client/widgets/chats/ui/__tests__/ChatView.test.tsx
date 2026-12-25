/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { render, screen } from '@testing-library/react';
import { useMessageDraft } from '@log-company/plugin-communication-ui/client';
import { App } from 'antd';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ChatView as View } from '../ChatView';

const getPlugin = vi.hoisted(() => vi.fn());

vi.mock('@nocobase/client', () => ({
  Plugin: class {},
  useApp: () => ({ getComponent: vi.fn(), pm: { get: getPlugin } }),
  useAPIClient: () => ({}),
  useCurrentUserContext: () => ({ data: { data: { id: 'current-user' } } }),
}));

function ChatView(props: Omit<React.ComponentProps<typeof View>, 'draft'>) {
  const draft = useMessageDraft<File>('chat-1');
  return <View {...props} draft={draft} />;
}

vi.mock('../../../../shared/lib', () => ({
  useChatTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../../../entities/chat', () => ({
  useChatDetails: () => ({
    details: {
      id: 'chat-1',
      title: 'Layout test chat',
      type: 'direct',
      unavailable: false,
    },
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  useChatMessages: () => ({
    messages: [],
    loading: false,
    loadingOlder: false,
    hasOlder: false,
    error: null,
    loadOlder: vi.fn(),
    send: vi.fn(),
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
