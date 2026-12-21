/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { expect, it, vi } from 'vitest';
import { DocumentsCatalogApi } from '../DocumentsCatalogApi';
import { catalogAttachmentTarget, processDocumentTarget, recordAttachmentTarget } from '../documentPreviewTargets';

const file = { id: '18', title: 'Документ.txt', file_size: 4 };

it('сохраняет область черновика и сигнал отмены при просмотре документа', async () => {
  const blob = new Blob(['test']);
  const request = vi.fn().mockResolvedValue({ data: blob });
  const client = { request } as unknown as APIClient;
  const signal = new AbortController().signal;
  const target = processDocumentTarget(client, file, 'draft-token');
  await expect(target.load(signal)).resolves.toBe(blob);
  expect(request).toHaveBeenCalledWith({
    url: 'processDocuments:download',
    method: 'get',
    params: { documentId: file.id, draftToken: 'draft-token' },
    responseType: 'blob',
    signal,
  });
});

it.each(['contracts', 'permit_documents'] as const)(
  'при запрете скачивания %s запрашивает защищённый просмотр в рамках компании',
  async (collection) => {
    const preview = { kind: 'text', text: 'test' };
    const request = vi.fn().mockResolvedValue({ data: { data: preview } });
    const client = { request } as unknown as APIClient;
    const owner = { collection, recordId: 7, companyId: '4' };
    const target = catalogAttachmentTarget(
      client,
      new DocumentsCatalogApi(client),
      { ...file, canDownload: false },
      owner,
    );
    const signal = new AbortController().signal;
    expect(target.download).toBeUndefined();
    await expect(target.protectedPreview?.(signal)).resolves.toEqual(preview);
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith({
      url: 'processDocuments:preview',
      method: 'post',
      data: { ...owner, attachmentId: file.id },
      signal,
    });
  },
);

it('использует собственное поле вложений без нативного запроса скачивания', async () => {
  const request = vi.fn();
  const client = { request } as unknown as APIClient;
  const blob = new Blob(['test']);
  const reader = { open: vi.fn().mockResolvedValue(blob) };
  const signal = new AbortController().signal;
  const target = recordAttachmentTarget(
    client,
    file,
    { collection: 'contracts', recordId: 7 },
    { reader, native: false },
  );
  expect(target.download).toBeUndefined();
  await expect(target.load(signal)).resolves.toBe(blob);
  expect(reader.open).toHaveBeenCalledWith(file.id, signal);
  expect(request).not.toHaveBeenCalled();
});
