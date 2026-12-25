/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SendFileLinksDialog } from '../SendFileLinksDialog';
import { DiscussionForwardAction, DiscussionForwardDialog } from '../DiscussionForwardAction';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({ Plugin: class {}, useAPIClient: () => api }));
vi.mock(
  '@log-company/plugin-chats/client',
  async () => import('../../../../../../../plugin-chats/src/client/widgets/chats/ui/ForwardToChatModal'),
);
afterEach(() => {
  cleanup();
  api.request.mockReset();
});

const source = { kind: 'process' as const, id: '13', ownerId: '47' };
const chats = [
  { id: '25', type: 'direct', title: 'Анна' },
  { id: '26', type: 'group', title: 'Доставка' },
  { id: '27', type: 'direct', title: 'Удалён', unavailable: true },
];
function show() {
  render(
    <App>
      <DiscussionForwardAction {...source} />
    </App>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Переслать' }));
}
const send = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Переслать' });
const response = (data: unknown) => ({ data: { data } });

it('показывает точный текст, исключает недоступные чаты и сохраняет ключ при повторе', async () => {
  const requests: Record<string, unknown>[] = [];
  api.request.mockImplementation(async ({ url, data }) => {
    if (url === 'chats:list') return response(chats);
    if (url === 'discussionForwards:preview') return response({ version: 'v1', text: 'Исходный текст' });
    requests.push(data);
    if (requests.length === 1) throw Error('network');
    return response({ sent: true });
  });
  show();
  await screen.findByText('Исходный текст');
  expect(screen.getByText(/Вложения не отправляются/)).toBeTruthy();
  expect(screen.queryByText('Удалён')).toBeNull();
  expect(send()).toBeDisabled();
  fireEvent.click(await screen.findByText('Доставка'));
  fireEvent.click(send());
  await screen.findByText(/Не удалось переслать/);
  fireEvent.click(send());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(requests[0]).toEqual({
    ...source,
    chatId: '26',
    version: 'v1',
    requestId: expect.stringMatching(/^[a-f0-9]{32}$/),
  });
  expect(requests[1]).toEqual(requests[0]);
});

it('требует подтвердить изменённый текст и не пересылает автоматически', async () => {
  let sends = 0;
  api.request.mockImplementation(async ({ url }) => {
    if (url === 'chats:list') return response(chats);
    if (url === 'discussionForwards:preview')
      return response(sends ? { version: 'b', text: 'Новый текст' } : { version: 'a', text: 'Было' });
    if (++sends === 1) throw { response: { status: 409, data: { errors: [{ message: 'Сообщение изменилось' }] } } };
    return response({ sent: true });
  });
  show();
  await screen.findByText('Было');
  fireEvent.click(await screen.findByText('Анна'));
  fireEvent.click(send());
  await screen.findByText('Новый текст');
  expect(sends).toBe(1);
  fireEvent.click(send());
  await waitFor(() => expect(sends).toBe(2));
});

it('без получателей отправка недоступна', async () => {
  api.request.mockImplementation(async ({ url }) =>
    response(url === 'chats:list' ? [] : { version: 'a', text: 'Сообщение' }),
  );
  show();
  await screen.findByText('Нет других доступных чатов');
  expect(send()).toBeDisabled();
});

it('из меню открывает окно сразу и при смене сообщения сбрасывает выбранный чат', async () => {
  const close = vi.fn();
  api.request.mockImplementation(async ({ url, params }) =>
    response(url === 'chats:list' ? chats : { text: 'Текст №' + params.id, version: 'v' + params.id }),
  );
  const dialog = (id: string) => (
    <App>
      <DiscussionForwardDialog source={{ ...source, id }} onClose={close} />
    </App>
  );
  const { rerender } = render(dialog('13'));
  await screen.findByText('Текст №13');
  expect(screen.getAllByRole('button', { name: 'Переслать' })).toHaveLength(1);
  fireEvent.click(await screen.findByText('Анна'));
  expect(send()).toBeEnabled();
  rerender(dialog('14'));
  await screen.findByText('Текст №14');
  expect(screen.queryByText('Текст №13')).toBeNull();
  expect(send()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(close).toHaveBeenCalledOnce();
  expect(api.request.mock.calls.some(([request]) => request.method === 'post')).toBe(false);
});

it.each(['file', 'text', 'both'])('отправляет только выбранные части сообщения (%s)', async (mode) => {
  const close = vi.fn();
  const files = [
    { id: '99', version: 'a', name: 'Акт.pdf' },
    { id: '98', version: 'b', name: 'Счёт.pdf' },
  ];
  const save = vi.fn();
  api.request.mockImplementation(async ({ url, data }) => {
    if (url === 'chats:list') return response(chats);
    if (url === 'fileForwards:preview') return response({ files, text: 'Согласовать', version: 'v' });
    save(url, data);
    return response({ sent: true });
  });
  render(
    <App>
      <SendFileLinksDialog source={source} fileId={mode === 'file' ? '99' : undefined} onClose={close} />
    </App>,
  );
  await screen.findByText('Согласовать');
  if (mode === 'both') fireEvent.click(screen.getByText('Акт.pdf'));
  fireEvent.click(await screen.findByText('Анна'));
  fireEvent.click(send());
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  const common = { chatId: '25', requestId: expect.stringMatching(/^[a-f0-9]{32}$/) };
  if (mode === 'text')
    expect(save).toHaveBeenCalledWith('discussionForwards:send', { ...common, ...source, version: 'v' });
  else
    expect(save).toHaveBeenCalledWith('fileForwards:send', {
      ...common,
      source,
      files: [{ id: '99', version: 'a' }],
      ...(mode === 'both' && { textVersion: 'v' }),
    });
});

it('предпросматривает выбор целиком и повторяет тот же запрос после обрыва связи', async () => {
  const sources = [source, { kind: 'shipment' as const, id: '13', ownerId: '40' }];
  const onSent = vi.fn();
  const save = vi
    .fn()
    .mockRejectedValueOnce(Error('network'))
    .mockResolvedValue(response({ sent: true }));
  api.request.mockImplementation(async ({ url, data }) => {
    if (url === 'chats:list') return response(chats);
    if (url === 'fileForwards:previewBatch')
      return response({
        items: [
          { text: 'Сверьте', version: 't1', files: [] },
          { files: [{ id: '9', name: 'Акт.pdf', version: 'f1' }] },
        ],
      });
    return save(url, data);
  });
  render(
    <App>
      <SendFileLinksDialog sources={sources} onClose={vi.fn()} onSent={onSent} />
    </App>,
  );
  await screen.findByText('Акт.pdf');
  expect(api.request).toHaveBeenCalledWith(
    expect.objectContaining({ url: 'fileForwards:previewBatch', data: { sources } }),
  );
  expect(screen.getByText('Сообщений к отправке: 2')).toBeTruthy();
  fireEvent.click(await screen.findByText('Анна'));
  const submit = send();
  fireEvent.click(submit);
  await screen.findByText(/Не удалось отправить/);
  expect(onSent).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
  expect(save.mock.calls[0]).toEqual([
    'fileForwards:send',
    {
      chatId: '25',
      requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
      items: [
        { source, files: [], textVersion: 't1' },
        { source: sources[1], files: [{ id: '9', version: 'f1' }] },
      ],
    },
  ]);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
});
