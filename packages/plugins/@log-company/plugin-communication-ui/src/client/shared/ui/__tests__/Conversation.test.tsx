/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useMessageDraft } from '../../model';
import { ConversationComposer } from '../ConversationComposer';
import { MessageBubble, SystemMessage } from '../MessageBubble';
import { MessageFeed } from '../MessageFeed';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Editor({ thread, send }: { thread: string; send: (text: string) => Promise<void> }) {
  const draft = useMessageDraft<File>(thread);
  return (
    <ConversationComposer
      text={draft.text}
      onChange={draft.changeText}
      canSend={!!draft.text.trim()}
      sending={draft.sending}
      onSelect={vi.fn()}
      onSend={() => draft.send(() => send(draft.text))}
    />
  );
}

it('отправляет по Enter один раз и сохраняет черновики при смене переписки до ответа', async () => {
  let finish!: () => void;
  const send = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const { rerender } = render(<Editor thread="a" send={send} />);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: 'Первое' } });
  expect(fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })).toBe(true);
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(input, { key: 'Enter', repeat: true });
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(send).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { value: 'Дописано' } });
  rerender(<Editor thread="b" send={send} />);
  expect(input).toHaveValue('');
  fireEvent.change(input, { target: { value: 'Другое' } });
  expect(screen.getByRole('button', { name: 'Отправить' })).toBeEnabled();
  await act(async () => finish());
  expect(input).toHaveValue('Другое');
  rerender(<Editor thread="a" send={send} />);
  expect(input).toHaveValue('Дописано');
});

function Timeline({ ids, older, load }: { ids: number[]; older: boolean; load: () => Promise<boolean> }) {
  const items = ids.map((id) => ({ id, createdAt: id < 4 ? '2024-02-01T10:00:00' : '2024-02-02T10:00:00' }));
  return (
    <MessageFeed
      items={items}
      loading={false}
      loadingOlder={false}
      hasOlder={older}
      getKey={(item) => String(item.id)}
      isOwn={(item) => item.id === 6}
      onLoadOlder={load}
      renderMessage={(item) => <span>{'Строка ' + item.id}</span>}
    />
  );
}

it('при подгрузке сохраняет позицию, группирует даты и не сдвигает чтение при входящем сообщении', async () => {
  const load = vi.fn(async () => true);
  const { rerender } = render(<Timeline ids={[3, 4]} older load={load} />);
  const log = screen.getByRole('log');
  Object.defineProperties(log, { scrollHeight: { value: 950 }, clientHeight: { value: 300 } });
  log.scrollTop = 20;
  fireEvent.scroll(log);
  const first = screen.getByText('Строка 3').parentElement;
  if (!first) throw new Error('Нет первого сообщения');
  let top = 40;
  vi.spyOn(first, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, top, 350, 55));
  fireEvent.click(screen.getByText('Загрузить предыдущие'));
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  top = 175;
  rerender(<Timeline ids={[1, 2, 3, 4]} older={false} load={load} />);
  expect(log.scrollTop).toBe(155);
  expect(screen.getAllByText('01.02.2024')).toHaveLength(1);
  expect(screen.getByText('02.02.2024')).toBeVisible();
  rerender(<Timeline ids={[1, 2, 3, 4, 5]} older={false} load={load} />);
  expect(log.scrollTop).toBe(155);
  rerender(<Timeline ids={[1, 2, 3, 4, 5, 6]} older={false} load={load} />);
  expect(log.scrollTop).toBe(950);
});

it('не раскрывает текст, цитату, вложения и действия удалённого сообщения', () => {
  render(
    <>
      <SystemMessage>Участник добавлен</SystemMessage>
      <MessageBubble
        own
        deletedLabel="Сообщение удалено"
        text="Скрытый текст"
        quote="Скрытая цитата"
        forwardedFrom="Скрытый автор"
        actions={<button>Удалить</button>}
        menu={{ items: [{ key: 'select', label: 'Выбрать' }] }}
      >
        Скрытое вложение
      </MessageBubble>
    </>,
  );
  expect(screen.getByText('Участник добавлен')).toBeVisible();
  expect(screen.getByText('Сообщение удалено')).toBeVisible();
  expect(screen.queryByText(/Скрыт/)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('после неудачной подгрузки можно повторить запрос той же страницы', async () => {
  const load = vi.fn(async () => false);
  render(<Timeline ids={[3, 4]} older load={load} />);
  const button = screen.getByText('Загрузить предыдущие');
  await act(async () => {
    fireEvent.click(button);
  });
  await act(async () => {
    fireEvent.click(button);
  });
  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Строка 3')).toBeVisible();
});

it.each(['нажатие', 'ПКМ'])('открывает меню троеточия через %s и закрывает после выбора действия', async (trigger) => {
  const forward = vi.fn();
  render(
    <MessageBubble own text="Сообщение" menu={{ items: [{ key: 'forward', label: 'Переслать', onClick: forward }] }} />,
  );
  const button = screen.getByRole('button', { name: 'Действия с сообщением' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  if (trigger === 'ПКМ') expect(fireEvent.contextMenu(button)).toBe(false);
  else fireEvent.click(button, { detail: 0 });
  const item = await screen.findByText('Переслать');
  expect(button).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(item);
  expect(forward).toHaveBeenCalledOnce();
  await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
});
