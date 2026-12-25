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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ForwardToProcessPanel } from '../ForwardToProcessPanel';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({ useAPIClient: () => api }));
afterEach(() => {
  cleanup();
  api.request.mockReset();
});

function show() {
  const target = { runId: '12', processNumber: 47 };
  const source = { chatId: '3', items: [{ messageId: '5' }, { messageId: '8', attachmentIds: ['11'] }] };
  const preview = { version: 'b'.repeat(64), texts: ['Первое', 'Ответ'] };
  const send = vi.fn().mockResolvedValue({ data: { data: { sent: true } } });
  const onSent = vi.fn();
  const requestId = 'c'.repeat(32);
  api.request.mockImplementation(async ({ url, params, data }) => {
    if (url === 'processForwards:preview') return { data: { data: preview } };
    if (url === 'processForwards:destinations')
      return { data: { data: { items: params.query === '47' ? [target] : [] } } };
    if (url === 'processForwards:send') return send(data);
    throw new Error('Лишний запрос');
  });
  render(
    <App>
      <ForwardToProcessPanel
        {...source}
        content="both"
        requestId={requestId}
        sending={false}
        setSending={vi.fn()}
        onSent={onSent}
        onClose={vi.fn()}
      />
    </App>,
  );
  return { send, onSent, expected: { ...source, ...target, version: preview.version, requestId } };
}

it('отправляет выбранные сообщения и файлы без предупреждения и сохраняет ключ при повторе', async () => {
  const { send, onSent, expected } = show();
  expect(await screen.findByText('Введите номер доступного процесса')).toBeVisible();
  const button = screen.getByRole('button', { name: 'Переслать' });
  expect(button).toBeDisabled();
  const input = screen.getByRole('textbox', { name: 'Номер процесса' });
  fireEvent.change(input, { target: { value: '№47' } });
  fireEvent.click(await screen.findByText('Процесс №47'));
  expect(screen.queryByText(/доступ к обсуждению процесса/)).toBeNull();
  expect(screen.queryByText('Первое')).toBeNull();
  expect(send).not.toHaveBeenCalled();
  send.mockRejectedValueOnce(new Error('Сеть'));
  fireEvent.click(button);
  await screen.findByText(/Не удалось подтвердить отправку/);
  expect(onSent).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(onSent).toHaveBeenCalledOnce());
  expect(send.mock.calls).toEqual([[expected], [expected]]);
});

it('сбрасывает адресата при поиске и требует обновить изменившееся сообщение', async () => {
  const { send, onSent } = show();
  const input = screen.getByRole('textbox', { name: 'Номер процесса' });
  fireEvent.change(input, { target: { value: '47' } });
  fireEvent.click(await screen.findByText('Процесс №47'));
  fireEvent.change(input, { target: { value: '0' } });
  const button = screen.getByRole('button', { name: 'Переслать' });
  expect(button).toBeDisabled();
  fireEvent.change(input, { target: { value: '47' } });
  fireEvent.click(await screen.findByText('Процесс №47'));
  send.mockRejectedValueOnce({ response: { status: 409 } });
  fireEvent.click(button);
  await screen.findByText(/Сообщения или процесс изменились/);
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByText('Обновить'));
  await screen.findByText('Процесс №47');
  expect(button).toBeDisabled();
  expect(onSent).not.toHaveBeenCalled();
});
