/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it, vi } from 'vitest';
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';
import { filterNativeAttachments } from '../filterNativeAttachments';

it('очищает запрещённые вложения из карточек, сохраняя остальные строки и счётчик', async () => {
  const body = {
    count: 3,
    rows: [
      { id: 1, name: 'Первый', documents: [{ id: 30 }] },
      { id: 2, name: 'Второй', documents: [{ id: 31 }] },
      { name: 'Без ключа', documents: [{ id: 32 }] },
    ],
  };
  const assertRead = vi.fn(async (id: string) => {
    if (id === '1') throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа.');
  });
  await filterNativeAttachments(body, assertRead);
  expect(body).toEqual({
    count: 3,
    rows: [{ id: 1, name: 'Первый' }, { id: 2, name: 'Второй', documents: [{ id: 31 }] }, { name: 'Без ключа' }],
  });
});

it('передаёт ошибку проверки вместо возврата непроверенного вложения', async () => {
  const reason = new Error('Ошибка БД');
  await expect(
    filterNativeAttachments({ id: 1, documents: [{ id: 2 }] }, async () => {
      throw reason;
    }),
  ).rejects.toBe(reason);
});

it('оставляет название, но исключает ссылку на оригинал и ключ объекта при запрете скачивания', async () => {
  const body = {
    id: 1,
    documents: [{ id: 44, title: 'Скан', url: '/private', path: 'storage', filename: 'key', extname: '.pdf' }],
  };
  await filterNativeAttachments(body, async () => false);
  expect(body.documents).toEqual([{ id: 44, title: 'Скан', extname: '.pdf' }]);
});

it('при запрете скачивания сохраняет даты и только поля для отображения имён', async () => {
  const body = {
    id: 1,
    documents: [
      {
        id: 45,
        createdAt: '2026-01-02',
        updatedAt: '2026-03-04',
        createdBy: { id: 10, nickname: 'Автор' },
        updatedBy: { id: 11, username: 'editor', email: 'private' },
      },
    ],
  };
  await filterNativeAttachments(body, async () => false);
  expect(body.documents).toEqual([
    {
      id: 45,
      createdAt: '2026-01-02',
      updatedAt: '2026-03-04',
      createdBy: { nickname: 'Автор' },
      updatedBy: { username: 'editor' },
    },
  ]);
});
