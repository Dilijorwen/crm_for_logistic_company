/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { ForwardFiles, type FilePorts } from '../ForwardFiles';

const source = { kind: 'process' as const, id: '41', ownerId: '522' };
const ref = { kind: 'run' as const, ownerId: '41', fileId: '554', fingerprint: 'v1' };
const file = { ...ref, name: 'Закрытый акт.pdf', canDownload: true };
const text = { kind: 'run' as const, id: '41', version: 't1', text: 'Проверьте' };
const request = { source, chatId: '7', requestId: 'a'.repeat(32), files: [{ id: '554', version: 'v1' }] };
function setup() {
  const tx = Symbol();
  const write = vi.fn().mockResolvedValue('ok');
  const files = vi.fn().mockResolvedValue([file]);
  const download = vi.fn().mockResolvedValue({ filename: file.name, content: 'bytes' });
  const ports: FilePorts<symbol> = {
    transaction: (work) => work(tx),
    read: async (item) =>
      item.kind === 'shipment' ? { ...text, kind: 'shipment', text: 'Отдельный комментарий' } : text,
    write,
    files,
    digest: (value) => createHash('sha256').update(value).digest('hex'),
    document: async () => undefined,
    download,
    preview: async () => undefined,
    links: async (actor, chatId, ids) =>
      actor === '1' && chatId === '7' && ids.includes('11') ? [{ ...ref, messageId: '11', position: 0 }] : [],
  };
  return { service: new ForwardFiles(ports, '1'), ports, tx, write, files, download };
}

it('сохраняет только выбранные части из проверенного комментария без имени файла и пути', async () => {
  const { service, tx, write } = setup();
  expect(await service.preview(source)).toEqual({
    files: [{ id: '554', name: file.name, version: 'v1' }],
    version: 't1',
    text: text.text,
  });
  expect(await service.send(request)).toBe('ok');
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({
      actorId: '1',
      text: 'Файл',
      source: { kind: 'file', id: '554' },
      files: [ref],
    }),
    tx,
  );
  expect(await service.send({ ...request, textVersion: 't1' })).toBe('ok');
  expect(write).toHaveBeenLastCalledWith(
    expect.objectContaining({ source: { kind: 'run', id: '41' }, text: text.text, files: [ref] }),
    tx,
  );
  expect(JSON.stringify(write.mock.calls)).not.toContain(file.name);
});

it('отклоняет запрос целиком при недоступном, повторном или изменившемся элементе', async () => {
  const { service, write } = setup();
  expect(await service.send({ ...request, files: [...request.files, { id: '777', version: 'v1' }] })).toBe('denied');
  expect(await service.send({ ...request, files: [...request.files, ...request.files] })).toBe('invalid');
  expect(await service.send({ ...request, files: [{ id: '554', version: 'stale' }] })).toBe('changed');
  expect(await service.send({ ...request, textVersion: 'stale' })).toBe('changed');
  expect(write).not.toHaveBeenCalled();
});

it('не раскрывает замену и повторно проверяет чат при открытии', async () => {
  const { service, files, download } = setup();
  expect(await service.canForward('7', '11', 1)).toBe(true);
  expect(await service.get('7', '11', 0, true)).toEqual({ file: { filename: file.name, content: 'bytes' } });
  files.mockResolvedValueOnce([]);
  expect(await service.preview(source)).toEqual({ text: text.text, version: 't1', files: [] });
  files.mockResolvedValue([{ ...file, fingerprint: 'v2' }]);
  expect(await service.canForward('7', '11', 1)).toBe(false);
  expect((await service.details('7', ['11'])).size).toBe(0);
  expect(await service.get('8', '11', 0, true)).toBeUndefined();
  expect(await service.get('7', '11', 1, true)).toBeUndefined();
  expect(download).toHaveBeenCalledOnce();
});

it('проверяет чат и все источники ссылок в транзакции пересылки', async () => {
  const { service, ports, tx, files } = setup();
  const doc = { kind: 'document' as const, ownerId: '23', fileId: '23' };
  ports.links = vi.fn().mockResolvedValue([
    { ...ref, messageId: '11', position: 0 },
    { ...doc, messageId: '11', position: 1, fingerprint: 'v2' },
  ]);
  ports.document = vi.fn().mockResolvedValue({ name: 'Документ.pdf', fingerprint: 'v2', canDownload: false });
  expect(await service.canForward('7', '11', 2, tx)).toBe(true);
  expect(ports.links).toHaveBeenCalledWith('1', '7', ['11'], tx);
  expect(files).toHaveBeenCalledWith([{ kind: 'run', id: '41' }], undefined, tx);
  expect(ports.document).toHaveBeenCalledWith(doc, tx);
});

it('проверяет прямой документ и ссылку из обсуждения в транзакции отправки', async () => {
  const { service, ports, tx, files, write } = setup();
  const doc = { kind: 'document' as const, ownerId: '23', fileId: '23' };
  ports.document = async (_key, current) =>
    current === tx ? { name: 'Документ.pdf', fingerprint: 'v2', canDownload: false } : undefined;
  expect(
    await service.send({ ...request, source: { ...doc, id: doc.fileId }, files: [{ id: '23', version: 'v2' }] }),
  ).toBe('ok');
  files.mockResolvedValue([]);
  ports.processLinks = async () => [{ ...doc, messageId: '41', position: 0, fingerprint: 'v2' }];
  expect(await service.send({ ...request, files: [{ id: '1', version: 'v2' }] })).toBe('ok');
  expect(write).toHaveBeenCalledTimes(2);
  ports.document = async () => undefined;
  expect(await service.send({ ...request, files: [{ id: '1', version: 'v2' }] })).toBe('denied');
  expect(write).toHaveBeenCalledTimes(2);
});

const fromShipment = { source: { ...source, kind: 'shipment' as const }, files: [], textVersion: 't1' };
const fromRun = { source, files: request.files };
it('отправляет сообщения ТС и ДТ с одинаковым номером в одной транзакции и привязывает повтор к полному выбору', async () => {
  const { service, tx, write } = setup();
  const send = () => service.sendBatch('7', request.requestId, [fromRun, fromShipment]);
  expect(await send()).toBe('ok');
  const [first, second] = write.mock.calls;
  expect(first).toEqual([expect.objectContaining({ requestId: request.requestId, text: 'Файл', files: [ref] }), tx]);
  expect(second).toEqual([
    expect.objectContaining({
      requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
      text: 'Отдельный комментарий',
      files: [],
    }),
    tx,
  ]);
  expect(first[0].requestId).not.toEqual(second[0].requestId);
  expect(await send()).toBe('ok');
  expect(write.mock.calls.slice(2)).toEqual([first, second]);
  expect(await service.sendBatch('7', request.requestId, [fromRun])).toBe('ok');
  expect(write.mock.calls[4][0].version).not.toBe(first[0].version);
});
it('не отправляет дубликаты из ленты процесса и ТС, пустой или слишком большой выбор', async () => {
  const { service, write } = setup();
  const many = Array.from({ length: 51 }, (_, i) => ({ ...fromRun, source: { ...source, id: String(i + 1) } }));
  for (const items of [
    [],
    [fromRun, { ...fromRun, source: { ...source, kind: 'run' as const } }],
    many,
    [{ ...fromRun, files: [] }],
    many.slice(0, 6).map((item) => ({ ...item, files: Array(10).fill(request.files[0]) })),
  ]) {
    expect(await service.sendBatch('7', request.requestId, items)).toBe('invalid');
  }
  expect(write).not.toHaveBeenCalled();
});
