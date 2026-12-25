/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../../../../entities/chat';
import { ForwardMessageModal } from '../ForwardMessageModal';
import { MessageItem } from '../MessageItem';

const originApi = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({
  Plugin: class {},
  useAPIClient: () => originApi,
  useApp: () => ({ getComponent: vi.fn() }),
}));
vi.mock('../../../../shared/lib', () => ({ useChatTranslation: () => ({ t: (key: string) => key }) }));
const forward = vi.hoisted(() => vi.fn());
vi.mock('../../../../entities/chat', async () => ({
  ...(await import('../../../../entities/chat/ui/ChatAvatar')),
  forwardChatMessages: forward,
  dispatchChatRefresh: vi.fn(),
}));
vi.mock('../AttachmentItem', () => ({ AttachmentItem: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

it('сохраняет текст и нейтральную подпись без ссылки на закрытый источник', () => {
  setup(false, { ...message, discussion: {} });
  expect(screen.getByText('Привет')).toBeTruthy();
  expect(screen.getByText('Переслано из обсуждения')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Из обсуждения/ })).toBeNull();
});

it('при отзыве прав во время перехода закрывает вкладку и убирает реквизиты', async () => {
  const close = vi.fn();
  const popup = vi.spyOn(window, 'open').mockReturnValue({ close } as unknown as Window);
  originApi.request.mockRejectedValueOnce({ response: { status: 404 } });
  try {
    setup(false, { ...message, discussion: { label: 'Процесс №4', author: 'Автор' } });
    fireEvent.click(screen.getByRole('button', { name: /Процесс №4/ }));
    await screen.findByText('Переслано из обсуждения');
    expect(screen.queryByText(/Процесс №4/)).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(originApi.request).toHaveBeenCalledWith(
      expect.objectContaining({ params: { chatId: '7', messageId: '9' } }),
    );
  } finally {
    popup.mockRestore();
  }
});

it('показывает недоступную ссылку без исходных данных, текста-заглушки и ZIP', async () => {
  setup(false, { ...message, text: 'Ссылка на файл', links: [{}] });
  expect(screen.queryByText('Ссылка на файл')).toBeNull();
  fireEvent.contextMenu(screen.getByText('Файл недоступен'));
  await screen.findByText('Переслать');
  expect(screen.queryByText(/Скачать/)).toBeNull();
});

it('запрашивает только защищённый просмотр по адресу сообщения и скрывает имя при отказе', async () => {
  vi.stubGlobal('open', vi.fn().mockReturnValue(null));
  originApi.request.mockRejectedValueOnce({ response: { status: 404 } });
  setup(false, { ...message, links: [{ name: 'Договор.pdf', canDownload: false }] });
  fireEvent.click(screen.getByRole('button', { name: 'Договор.pdf' }));
  await screen.findByText('Файл недоступен');
  expect(screen.queryByText('Договор.pdf')).toBeNull();
  expect(originApi.request).toHaveBeenCalledWith(
    expect.objectContaining({
      url: 'fileForwards:open',
      params: { chatId: '7', messageId: '9', position: 0, mode: 'preview' },
    }),
  );
});

it('для одной ссылки сохраняет одно меню по ПКМ, скачивание без ZIP', async () => {
  setup(false, { ...message, links: [{ name: 'Договор.pdf', canDownload: true }] });
  expect(screen.queryByRole('button', { name: /Действия с файлом/ })).toBeNull();
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Договор.pdf' }));
  await screen.findByText('Скачать');
  expect(screen.queryByText(/ZIP/)).toBeNull();
});

it('разрешает переслать сохранённый текст без недоступного файла', async () => {
  const source = [{ message: { ...message, discussion: {}, links: [{}] }, whole: true, files: [] }];
  const destination = {
    id: '8',
    title: 'Получатель',
    type: 'group' as const,
    lastMessage: null,
    unavailable: false,
    unreadCount: 0,
    updatedAt: message.createdAt,
  };
  render(
    <App>
      <ForwardMessageModal
        source={source}
        currentUserId="2"
        chats={[destination]}
        onClose={vi.fn()}
        onForwarded={vi.fn()}
      />
    </App>,
  );
  fireEvent.click(await screen.findByText('Получатель'));
  const button = screen.getByRole('button', { name: 'Переслать' });
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByText('Только текст'));
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(forward).toHaveBeenCalledWith(originApi, '7', [{ messageId: '9', textOnly: true }], '8', expect.any(String));
});

it('открывает защищённый файл из обсуждения в новой вкладке с учётом права на скачивание', async () => {
  const tab = Object.assign(new EventTarget(), {
    opener: window as Window | null,
    document: document.implementation.createHTMLDocument(),
    close: vi.fn(),
  });
  const open = vi.fn().mockReturnValue(tab);
  vi.stubGlobal('open', open);
  originApi.request.mockResolvedValueOnce({ data: { data: { kind: 'text', text: 'Только просмотр' } } });
  setup(false, { ...message, links: [{ name: 'Договор.txt', canDownload: false }] });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Договор.txt' }));
  });
  expect(open).toHaveBeenCalledOnce();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(tab.document.body.textContent).toContain('Только просмотр');
  expect(tab.document.body.textContent).not.toContain('Скачать');
  act(() => {
    tab.dispatchEvent(new Event('pagehide'));
  });
});
