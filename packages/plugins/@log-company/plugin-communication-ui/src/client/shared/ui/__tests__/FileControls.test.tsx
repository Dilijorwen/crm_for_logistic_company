/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FileAttachment, FileItem } from '../FileItem';
import { FilePreviewDialog } from '../FilePreviewDialog';
import { FileInput, PendingFile } from '../FileSelection';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('сохраняет полное имя в списке и во вложении, скрывает отсутствующий размер и пустое меню', () => {
  const title = 'Договор-' + 'очень-длинный-'.repeat(12) + '.pdf';
  const open = vi.fn();
  const { rerender } = render(<FileItem title={title} onOpen={open} />);
  const button = screen.getByRole('button', { name: title });
  button.focus();
  expect(button).toHaveFocus();
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
  rerender(<FileAttachment title={title} items={[]} />);
  expect(screen.getByTitle(title)).toHaveTextContent(title);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText('0 Б')).toBeNull();
  rerender(<FileAttachment title={title} size={0} />);
  expect(screen.getByText('0 Б')).toBeVisible();
});

it('разрешает выбрать тот же файл после отмены и показывает прогресс и ошибку', () => {
  const select = vi.fn();
  const remove = vi.fn();
  const file = new File(['abc'], 'Опись.csv');
  const { container, rerender } = render(<FileInput onSelect={select} />);
  const input = container.querySelector('input');
  if (!input) throw new Error('Нет поля выбора файла');
  for (let n = 0; n < 2; n++) fireEvent.change(input, { target: { files: [file] } });
  expect(select).toHaveBeenCalledTimes(2);
  rerender(<PendingFile name={file.name} uploading percent={38} onRemove={remove} />);
  expect(screen.getByText('38%')).toBeVisible();
  expect(screen.getByRole('button')).toBeDisabled();
  rerender(<PendingFile name={file.name} failed onRemove={remove} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить файл');
  fireEvent.click(screen.getByRole('button', { name: 'Убрать файл Опись.csv' }));
  expect(remove).toHaveBeenCalledOnce();
});

it('не запрашивает оригинал и не открывает скачивание при ошибке защищённого просмотра', async () => {
  const load = vi.fn();
  const download = vi.fn();
  const protectedPreview = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ kind: 'text', text: 'Копия' });
  render(
    <FilePreviewDialog
      file={{ name: 'Договор.pdf', load, protectedPreview }}
      onDownload={download}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
  await screen.findByText('Копия');
  expect(screen.queryByText('Скачать')).toBeNull();
  expect(load).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it('показывает допустимое действие для большого и неподдерживаемого вложения без чтения содержимого', () => {
  const load = vi.fn();
  const download = vi.fn();
  const { rerender } = render(
    <FilePreviewDialog
      file={{ name: 'Данные.xlsx', size: 30 * 1024 * 1024, load }}
      onDownload={download}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByText(/слишком большой/)).toBeInTheDocument();
  rerender(<FilePreviewDialog file={{ name: 'данные.bin', load }} onDownload={download} onClose={vi.fn()} />);
  expect(screen.getByText(/нет предпросмотра/)).toBeInTheDocument();
  expect(screen.getByText('Скачать')).toBeInTheDocument();
  expect(load).not.toHaveBeenCalled();
});

it.each([
  ['Накладная.pdf', 'application/pdf', 'object'],
  ['Кадр.png', 'image/png', 'img'],
  ['Звук.mp3', 'audio/mpeg', 'audio'],
  ['Запись.mp4', 'video/mp4', 'video'],
])('показывает %s и освобождает временный адрес после закрытия', async (name, mime, tag) => {
  const revokeObjectURL = vi.fn();
  const createObjectURL = vi.fn(() => 'blob:preview');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static revokeObjectURL = revokeObjectURL;
      static createObjectURL = createObjectURL;
    },
  );
  const data = new Blob(['%PDF-1.6'], { type: mime });
  data.slice = () => Object.assign(new Blob(), { text: async () => '%PDF-' });
  const { unmount } = render(
    <FilePreviewDialog file={{ name, load: async () => data }} onDownload={vi.fn()} onClose={vi.fn()} />,
  );
  await waitFor(() =>
    expect(document.querySelector(tag)).toHaveAttribute(tag === 'object' ? 'data' : 'src', 'blob:preview'),
  );
  unmount();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview');
});
