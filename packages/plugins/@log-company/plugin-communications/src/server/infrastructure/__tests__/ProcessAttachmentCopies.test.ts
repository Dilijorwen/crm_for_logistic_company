/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { Plugin } from '@nocobase/server';
import { FileStorageService } from '@log-company/plugin-file-storage';
import { it, vi, expect } from 'vitest';
import { ProcessAttachmentCopies } from '../ProcessAttachmentCopies';

const bytes = Buffer.from('%PDF-1.6 test');
const file = { id: '123', fileName: 'Документ.pdf', mimeType: 'application/pdf', size: bytes.length };
function setup() {
  const download = vi.fn().mockImplementation(async () => ({ ...file, content: Readable.from(bytes) }));
  const pending = new Map<string, Buffer>();
  const store = vi.fn(async ({ key, filePath }: { key: string; filePath: string }) => {
    pending.set(key, await readFile(filePath));
  });
  const storage = { area: () => ({ store }) };
  const enqueue = vi.fn();
  const attachments = { findOne: vi.fn(), create: vi.fn().mockResolvedValue({ get: () => 42 }) };
  const storages = { findOne: async () => ({ get: (name: string) => (name === 'path' ? '/docs/' : 19) }) };
  const plugin = {
    db: {
      getRepository: (name: string) => (name === 'storages' ? storages : attachments),
      sequelize: { transaction: (work: (tx: object) => Promise<unknown>) => work({}) },
    },
    app: { pm: { get: () => ({ storage, deletionQueue: { enqueue } }) } },
  } as unknown as Plugin;
  const copies = new ProcessAttachmentCopies(plugin, '3', download);
  return { copies, download, store, pending, attachments, enqueue, storage };
}
it('сохраняет независимую копию в хранилище вложений процесса и убирает временный файл', async () => {
  const { copies, download, store, pending, attachments, enqueue } = setup();
  expect(await copies.transaction((tx) => copies.copy(file, tx))).toBe('42');
  const { key, filePath } = store.mock.calls[0][0];
  expect(download).toHaveBeenCalledWith(file.id, '3');
  expect(pending.get(key)).toEqual(bytes);
  expect(key).toMatch(/^docs\/[a-f0-9-]{36}\.pdf$/);
  expect(attachments.create.mock.calls[0][0].values).toMatchObject({
    title: 'Документ',
    filename: key.slice(5),
    path: 'docs',
    storageId: '19',
    mimetype: 'application/pdf',
    size: file.size,
    createdById: '3',
    meta: { attachmentPurpose: 'process-discussion' },
  });
  await expect(readFile(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(enqueue).not.toHaveBeenCalled();
});
it('после ошибки очищает только неподтверждённые копии, не трогает исходные файлы', async () => {
  const { copies, store, attachments, enqueue } = setup();
  attachments.findOne.mockResolvedValueOnce({ id: '42' }).mockResolvedValueOnce(null);
  await expect(
    copies.transaction(async (tx) => {
      await copies.copy(file, tx);
      await copies.copy(file, tx);
      throw new Error('Сбой');
    }),
  ).rejects.toThrow('Сбой');
  expect(enqueue.mock.calls).toEqual([['attachments', [store.mock.calls[1][0].key], { currentOnly: true }]]);
});
it('останавливает пакет при неверном размере, сигнатуре или недопустимом имени', async () => {
  const { copies, download, store } = setup();
  for (const content of [Buffer.from('x'), Buffer.alloc(file.size + 1), Buffer.alloc(file.size)]) {
    download.mockResolvedValueOnce({ ...file, content: Readable.from(content) });
    await expect(copies.transaction((tx) => copies.copy(file, tx))).rejects.toThrow();
  }
  const invalid = { ...file, fileName: '../a.pdf' };
  download.mockResolvedValueOnce({ ...invalid, content: Readable.from(bytes) });
  await expect(copies.transaction((tx) => copies.copy(invalid, tx))).rejects.toThrow();
  expect(store).not.toHaveBeenCalled();
});
it.runIf(process.env.CHAT_MINIO_INTEGRATION === '1')(
  'открывает копию PDF в MinIO после удаления исходного объекта чата',
  async () => {
    const {
      CHAT_MINIO_ENDPOINT: endpoint,
      CHAT_MINIO_ACCESS_KEY: accessKey,
      CHAT_MINIO_SECRET_KEY: secretKey,
    } = process.env;
    if (!endpoint || !accessKey || !secretKey) throw new Error('Нужны параметры тестового MinIO.');
    const service = new FileStorageService(
      { endpoint, accessKey, secretKey, region: 'us-east-1', bucket: 'log-company-chats-test' },
      () => {},
    );
    await service.ensureReady();
    const { copies, storage, download, attachments } = setup();
    const source = service.area('chat-attachments');
    const target = service.area('attachments');
    const dir = await mkdtemp(join(tmpdir(), 'discussion-test-'));
    const key = randomUUID() + '.pdf';
    const filePath = join(dir, key);
    let copyKey = '';
    try {
      await writeFile(filePath, bytes);
      await source.store({ key, filePath, size: bytes.length, contentType: 'application/pdf' });
      Object.assign(storage, { area: (name: 'attachments') => service.area(name) });
      download.mockImplementation(async () => ({ ...file, content: await source.open(key) }));
      await copies.transaction((tx) => copies.copy(file, tx));
      copyKey = 'docs/' + attachments.create.mock.calls[0][0].values.filename;
      await source.delete(key, true);
      expect(await buffer(await target.open(copyKey))).toEqual(bytes);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await source.delete(key, true);
      if (copyKey) await target.delete(copyKey, true);
    }
  },
);
