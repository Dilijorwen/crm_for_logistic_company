/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../../../entities/chat';
import { MessageItem } from '../MessageItem';

vi.mock('../../../../shared/lib', () => ({ useChatTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../entities/chat', () => import('../../../../entities/chat/ui/ChatAvatar'));
vi.mock('../AttachmentItem', () => ({ AttachmentItem: () => null }));
afterEach(cleanup);

const message: ChatMessage = {
  id: '9',
  authorId: '2',
  authorName: 'Анна Смирнова',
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

function setup(isGroup: boolean, item = message) {
  const actions = { onReply: vi.fn(), onDelete: vi.fn() };
  const selection = {
    selected: [],
    count: 0,
    files: [],
    forward: [],
    downloading: false,
    toggle: vi.fn(),
    clear: vi.fn(),
    openForward: vi.fn(),
    closeForward: vi.fn(),
    download: vi.fn(),
  };
  render(
    <App>
      <MessageItem message={item} currentUserId="1" isGroup={isGroup} {...actions} selection={selection} />
    </App>,
  );
  return { ...actions, ...selection };
}

it('в личном чате не повторяет имя, даёт ответить по ПКМ, не предлагает удаление без прав', async () => {
  const { onReply } = setup(false);
  expect(screen.queryByText(message.authorName)).toBeNull();
  fireEvent.contextMenu(screen.getByText('Привет'));
  const reply = await screen.findByText('Ответить');
  expect(screen.queryByText('Удалить')).toBeNull();
  fireEvent.click(reply);
  expect(onReply).toHaveBeenCalledWith(message.id);
});

it('в группе показывает имя с инициалами и даёт переслать через троеточие', async () => {
  const { openForward } = setup(true);
  expect(screen.getByText(message.authorName)).toBeTruthy();
  expect(screen.getByText('АС')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Действия с сообщением' }));
  fireEvent.click(await screen.findByText('Переслать'));
  expect(openForward).toHaveBeenCalledWith([{ message, whole: true, files: [] }]);
});

it('скрывает содержимое удалённой цитаты и подписывает собственное сообщение в группе', () => {
  setup(true, {
    ...message,
    authorId: '1',
    replyToMessageId: '8',
    reply: { authorId: '2', authorName: 'Анна', text: 'Не показывать', deleted: true },
  });
  expect(screen.getByText('Вы')).toBeTruthy();
  expect(screen.queryByText('Не показывать')).toBeNull();
  expect(screen.getByText('Исходное сообщение недоступно')).toBeTruthy();
});
