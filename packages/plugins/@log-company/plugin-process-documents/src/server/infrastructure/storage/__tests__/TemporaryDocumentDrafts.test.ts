/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TemporaryDocumentDrafts } from '../TemporaryDocumentDrafts';

const form = { resource: 'our_companies', recordId: null } as const;
const staged = async (dir: string) => {
  const filePath = path.join(dir, 'file');
  await writeFile(filePath, 'test');
  return { files: [{ path: filePath, originalName: 'Контракты/Договор.txt', size: 4, mimeType: 'text/plain' }] };
};

describe('Временные файлы формы', () => {
  let root: string;
  let drafts: TemporaryDocumentDrafts;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'temp-document-test-'));
    drafts = new TemporaryDocumentDrafts(root, () => undefined);
  });
  afterEach(async () => {
    drafts.stop();
    await rm(root, { recursive: true, force: true });
  });

  it('сохраняет файлы на диске для повторного сохранения и удаляет при отмене', async () => {
    const batch = await drafts.stage('1', form, staged);
    const session = drafts.acquire([batch.token], '1', form);
    const [file] = session.destinations[0].files;
    expect(file.originalName).toBe('Контракты/Договор.txt');
    expect(await readFile(file.path, 'utf8')).toBe('test');
    await session.release();
    const retry = drafts.acquire([batch.token], '1', form);
    await retry.release();
    await drafts.discard([batch.token], '1');
    expect(await readdir(root)).toEqual([]);
  });

  it('переименовывает и удаляет только выбранный файл без смены папки или расширения', async () => {
    const batch = await drafts.stage('1', form, async (directory) => {
      const { files } = await staged(directory);
      const secondPath = path.join(directory, 'second');
      await writeFile(secondPath, 'other');
      return { files: [...files, { ...files[0], path: secondPath, originalName: 'Контракты/Другой.txt' }] };
    });
    const [first, second] = batch.files;
    await expect(drafts.editFile('2', batch.token, first.id, 'Новое')).rejects.toMatchObject({ code: 'DRAFT_ACCESS_DENIED' });
    await expect(drafts.editFile('1', batch.token, first.id, '../новое')).rejects.toMatchObject({ code: 'INVALID_DOCUMENT_NAME' });
    await expect(drafts.editFile('1', batch.token, first.id, 'Другой')).rejects.toMatchObject({ code: 'DOCUMENT_NAME_CONFLICT' });
    const renamed = await drafts.editFile('1', batch.token, first.id, 'Новое');
    expect(renamed?.files[0]).toMatchObject({ id: first.id, name: 'Контракты/Новое.txt' });
    const session = drafts.acquire([batch.token], '1', form);
    const [file] = session.destinations[0].files;
    expect(file.originalName).toBe('Контракты/Новое.txt');
    await expect(drafts.editFile('1', batch.token, first.id, null)).rejects.toMatchObject({ code: 'FORM_DRAFT_BUSY' });
    await session.release();
    const afterDelete = await drafts.editFile('1', batch.token, first.id, null);
    expect(afterDelete?.files.map(({ id }) => id)).toEqual([second.id]);
    await expect(readFile(file.path)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(drafts.editFile('1', batch.token, first.id, null)).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    expect(await drafts.editFile('1', batch.token, second.id, null)).toBeNull();
    expect(await readdir(root)).toEqual([]);
  });

  it('разрешает завершить только сохранение той же записи и того же пользователя', async () => {
    const batch = await drafts.stage('1', form, staged);
    expect(() => drafts.acquire([batch.token], '2', form)).toThrow();
    await expect(drafts.discard([batch.token], '2')).rejects.toThrow();
    expect(() => drafts.acquire([batch.token], '1', { ...form, recordId: '10' })).toThrow();
    expect(() => drafts.acquire([batch.token], '1', { ...form, resource: 'contracts' })).toThrow();
    const session = drafts.acquire([batch.token], '1', form);
    expect(() => drafts.acquire([batch.token], '1', form)).toThrow();
    await session.release(true);
    expect(await readdir(root)).toEqual([]);
    expect(() => drafts.acquire([batch.token], '1', form)).toThrow();
  });

  it('восстанавливает файлы, права и переименования после перезапуска сервиса', async () => {
    await drafts.start();
    const batch = await drafts.stage('1', form, staged);
    await drafts.editFile('1', batch.token, batch.files[0].id, 'Устав');
    drafts.stop();

    drafts = new TemporaryDocumentDrafts(root, () => undefined);
    await drafts.start();
    expect(() => drafts.acquire([batch.token], '2', form)).toThrow();
    const session = drafts.acquire([batch.token], '1', form);
    const [file] = session.destinations[0].files;
    expect(file.originalName).toBe('Контракты/Устав.txt');
    expect(await readFile(file.path, 'utf8')).toBe('test');
    await session.release(true);
    expect(await readdir(root)).toEqual([]);
  });

  it('автоматически удаляет забытый черновик без запроса отмены', async () => {
    vi.useFakeTimers();
    try {
      await drafts.start();
      const batch = await drafts.stage('1', form, staged);
      expect(await readdir(root)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      await vi.waitFor(async () => expect(await readdir(root)).toEqual([]));
      expect(() => drafts.acquire([batch.token], '1', form)).toThrow();
    } finally {
      drafts.stop();
      vi.useRealTimers();
    }
  });

  it('ограничивает общий объём черновиков 10 ГБ независимо от лимита одной загрузки', async () => {
    const mb = 1024 ** 2;
    const receive = (sizes: number[]) => async (directory: string) => ({
      files: sizes.map((size) => ({
        path: path.join(directory, 'file'),
        size: size * mb,
        originalName: 'test.txt',
        mimeType: 'text/plain',
      })),
    });
    for (const actor of ['1', '2', '3', '4']) {
      await drafts.stage(actor, form, receive([500, 500, 500, 500, 500]));
    }
    await drafts.stage('5', form, receive([240]));
    await expect(drafts.stage('6', form, receive([1]))).rejects.toMatchObject({ code: 'FORM_DRAFT_BUSY' });
    expect(await readdir(root)).toHaveLength(5);
  });
});
