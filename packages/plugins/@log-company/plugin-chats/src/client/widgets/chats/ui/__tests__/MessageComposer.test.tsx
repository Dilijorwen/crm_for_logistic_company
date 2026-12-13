/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import { expect, it, vi } from 'vitest';
import { MessageComposer } from '../MessageComposer';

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
