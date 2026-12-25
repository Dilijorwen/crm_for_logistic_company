/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { DocumentsCatalogApi } from '../../../../entities/process-document';
import { DocumentsCatalogList } from '../DocumentsCatalogList';
import { DocumentPreviewDialog } from '../DocumentPreviewDialog';

vi.mock('@nocobase/client', () => ({ Plugin: class {}, css: () => '' }));

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: false, media: query, addListener: vi.fn(), removeListener: vi.fn() }),
  });
});

it('переключает страницы разрешительных документов без повторной загрузки группы', async () => {
  const rows = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, title: `Документ ${index + 1}.pdf` }));
  const listPermitAttachments = vi.fn().mockResolvedValue({ rows, total: rows.length, incomplete: true });
  const api = { listPermitAttachments } as unknown as DocumentsCatalogApi;
  render(
    <DocumentsCatalogList
      api={api}
      query={{ kind: 'permitAttachments', companyId: '4', permitIds: ['10'] }}
      open={vi.fn()}
      fileList
    />,
  );
  expect(await screen.findByText('Документ 1.pdf')).toBeVisible();
  expect(screen.getByText('Часть вложений недоступна. Показаны полученные файлы.')).toBeVisible();
  fireEvent.click(screen.getByTitle('2'));
  expect(await screen.findByText('Документ 26.pdf')).toBeVisible();
  expect(screen.queryByText('Документ 1.pdf')).toBeNull();
  expect(listPermitAttachments).toHaveBeenCalledTimes(1);
  expect(listPermitAttachments).toHaveBeenCalledWith('4', ['10']);
});

it('не загружает слишком большой файл при открытии предпросмотра', async () => {
  const load = vi.fn().mockResolvedValue(new Blob());
  render(<DocumentPreviewDialog file={{ name: 'large.xlsx', size: 21 * 1024 * 1024, load }} onClose={vi.fn()} />);
  expect(await screen.findByText('Файл слишком большой для предпросмотра. Его можно скачать.')).toBeInTheDocument();
  expect(load).not.toHaveBeenCalled();
  expect(await screen.findByRole('button', { name: 'Скачать' })).toBeEnabled();
});

it('при запрете скачивания показывает только результат серверного предпросмотра', async () => {
  const load = vi.fn();
  const protectedPreview = vi.fn(async () => ({ kind: 'text' as const, text: 'Текст копии' }));
  render(<DocumentPreviewDialog file={{ name: 'Договор.docx', load, protectedPreview }} onClose={vi.fn()} />);
  await waitFor(() => expect(screen.getByText('Текст копии')).toBeVisible());
  expect(load).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Скачать' })).toBeNull();
});
