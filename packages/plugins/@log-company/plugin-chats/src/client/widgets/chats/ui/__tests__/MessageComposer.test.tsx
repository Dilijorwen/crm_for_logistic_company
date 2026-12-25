/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useMessageDraft } from '@log-company/plugin-communication-ui/client';
import { App } from 'antd';
import React from 'react';
import { expect, it, vi } from 'vitest';
import { MessageComposer as View } from '../MessageComposer';

function MessageComposer({
  chatId = 'chat-1',
  ...props
}: Omit<React.ComponentProps<typeof View>, 'draft'> & { chatId?: string }) {
  const draft = useMessageDraft<File>(chatId);
  return <View {...props} draft={draft} />;
}

vi.mock('@nocobase/client', () => ({ Plugin: class {} }));
vi.mock('../../../../shared/lib', () => ({ useChatTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../entities/chat', () => ({ errorMessage: () => 'Ошибка' }));

it('keeps edits after send starts and clears only the submitted attachments', async () => {
  let complete!: () => void;
  const onSend = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  const { container } = render(
    <App>
      <MessageComposer disabled={false} onSend={onSend} />
    </App>,
  );
  const input = screen.getByRole('textbox');
  const files = container.querySelector<HTMLInputElement>('input[type=file]');
  if (!files) throw new Error('Отсутствует поле выбора файлов');
  const first = new File(['abc'], 'first.pdf');
  fireEvent.change(files, { target: { files: [first] } });
  fireEvent.change(input, { target: { value: 'Первое' } });
  fireEvent.click(screen.getByRole('button', { name: 'messages.send' }));
  expect(onSend).toHaveBeenCalledWith('Первое', [first]);
  fireEvent.change(input, { target: { value: 'Следующее' } });
  fireEvent.change(files, { target: { files: [new File(['abc'], 'second.pdf')] } });
  await act(async () => complete());
  expect(input).toHaveValue('Следующее');
  expect(screen.queryByText('first.pdf')).toBeNull();
  expect(screen.getByText('second.pdf')).toBeVisible();
});

it('не отправляет черновик с вложением в соседний чат и позволяет повторить отправку после ошибки', async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined);
  const editor = (chatId: string) => (
    <App>
      <MessageComposer chatId={chatId} disabled={false} onSend={send} />
    </App>
  );
  const { container, rerender } = render(editor('first'));
  const input = screen.getByRole('textbox');
  const files = container.querySelector<HTMLInputElement>('input[type=file]');
  if (!files) throw new Error('Нет поля выбора файлов');
  const bill = new File(['a'], 'Счёт.pdf');
  fireEvent.change(input, { target: { value: 'Оплата' } });
  fireEvent.change(files, { target: { files: [bill] } });
  rerender(editor('second'));
  expect(input).toHaveValue('');
  expect(screen.queryByText(bill.name)).toBeNull();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(send).not.toHaveBeenCalled();
  rerender(editor('first'));
  expect(input).toHaveValue('Оплата');
  fireEvent.keyDown(input, { key: 'Enter' });
  await screen.findByText('Ошибка');
  expect(screen.getByText(bill.name)).toBeVisible();
  expect(input).toHaveValue('Оплата');
  fireEvent.keyDown(input, { key: 'Enter' });
  await waitFor(() => expect(input).toHaveValue(''));
  expect(send).toHaveBeenNthCalledWith(2, 'Оплата', [bill]);
});
