/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { ForwardToProcess } from '../ForwardToProcess';

describe('Пересылка сообщений в процесс', () => {
  it('перепроверяет автора и файлы без текста перед отправкой, не возвращает внутренние ссылки в ответе', async () => {
    const file = { id: '64', fileName: 'Акт.pdf', size: 45 };
    const row = { id: '9', text: '', forwardedFrom: 'Елена', files: [file] };
    const selection = { chatId: '12', messageIds: ['9'], items: [{ messageId: '9', attachmentIds: ['64'] }] };
    const publish = vi.fn().mockResolvedValue('ok');
    const service = new ForwardToProcess<number>({
      read: async () => [row],
      digest: (value) => createHash('sha256').update(value).digest('hex'),
      transaction: (work) => work(1),
      options: async () => [],
      publish,
    });
    const preview = await service.preview(selection);
    expect(preview).toEqual({ texts: [''], version: expect.any(String) });
    const input = {
      ...selection,
      runId: '4',
      processNumber: 47,
      version: preview?.version ?? '',
      requestId: 'a'.repeat(32),
    };
    row.forwardedFrom = 'Другой';
    expect(await service.send(input)).toBe('changed');
    row.forwardedFrom = 'Елена';
    file.size = 120;
    expect(await service.send(input)).toBe('changed');
    expect(publish).not.toHaveBeenCalled();
    file.size = 45;
    expect(await service.send(input)).toBe('ok');
    expect(publish.mock.calls[0][1]).toEqual([row]);
  });
  it('откатывает весь пакет при отказе записи и сверяет исходное сообщение после предпросмотра', async () => {
    const saved: string[] = [];
    const row = { id: '5', text: 'Текст' };
    const read = vi.fn().mockImplementation(async () => [row]);
    const publish = vi
      .fn()
      .mockImplementation(async (_target, messages: (typeof row)[], _key, _version, tx: string[]) => {
        tx.push(...messages.map((message) => message.text));
        return 'unavailable';
      });
    const service = new ForwardToProcess<string[]>({
      digest: (value) => value,
      options: async () => [],
      read,
      publish,
      transaction: async (work) => {
        const tx: string[] = [];
        const result = await work(tx);
        saved.push(...tx);
        return result;
      },
    });
    const selection = { chatId: '7', messageIds: ['5'] };
    const preview = await service.preview(selection);
    const input = {
      ...selection,
      runId: '9',
      processNumber: 47,
      requestId: 'a'.repeat(32),
      version: preview?.version ?? '',
    };
    expect(await service.send(input)).toBe('unavailable');
    expect(saved).toEqual([]);
    expect(publish).toHaveBeenCalledOnce();
    row.text = 'Изменено';
    expect(await service.send(input)).toBe('changed');
    read.mockResolvedValueOnce(undefined);
    expect(await service.send(input)).toBe('denied');
    expect(publish).toHaveBeenCalledOnce();
  });
});
