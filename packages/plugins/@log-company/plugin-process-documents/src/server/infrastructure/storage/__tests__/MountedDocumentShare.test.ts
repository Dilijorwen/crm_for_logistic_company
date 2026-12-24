/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MountedDocumentShare } from '../MountedDocumentShare';

const directories: string[] = [];

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'crm-share-'));
  directories.push(root);
  const upload = join(root, 'upload.txt');
  await writeFile(upload, 'Из CRM');
  return { root, upload, share: new MountedDocumentShare(root) };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe('MountedDocumentShare', () => {
  it('показывает и открывает большой файл на диске и обнаруживает изменение версии', async () => {
    const { root, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const folders = ['Компании', '1'];
    await mkdir(join(root, ...folders), { recursive: true });
    const path = join(root, ...folders, 'Акт.pdf');
    await writeFile(path, '%PDF-1.4');
    const size = 5 * 1024 ** 3 + 123;
    await truncate(path, size);
    const listing = await share.list(folders);
    expect(listing.files[0]).toMatchObject({ title: 'Акт.pdf', size });
    const opened = await share.open([...folders, 'Акт.pdf']);
    expect(opened.size).toBe(size);
    opened.content.destroy();
    await expect(share.open([...folders, 'Акт.pdf'], { size, modified: 0 })).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_CONFLICT',
    });
  });
  it('пишет обычный файл и считывает изменённую версию', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const folder = ['Поставки', '42', 'Бухгалтерия'];
    const path = [...folder, 'Инвойс.txt'];
    await share.store(path, upload);
    const windowsPath = join(root, ...path);
    expect(await readFile(windowsPath, 'utf8')).toBe('Из CRM');
    await writeFile(windowsPath, 'Из Проводника');
    const opened = await share.open(path);
    const chunks: Buffer[] = [];
    for await (const chunk of opened.content) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString()).toBe('Из Проводника');
    expect(await share.list(folder)).toMatchObject({
      files: [{ title: 'Инвойс.txt', size: Buffer.byteLength('Из Проводника') }],
      present: ['Инвойс.txt'],
    });
  });

  it('отказывает без маркера и при переходе через ссылку', async () => {
    const { root, upload, share } = await fixture();
    await expect(share.store(['Поставки', '42', 'Акт.txt'], upload)).rejects.toMatchObject({
      code: 'DOCUMENT_SHARE_UNAVAILABLE',
    });
    await writeFile(join(root, '.crm-smb-share'), '');
    await mkdir(join(root, 'target'));
    await symlink(join(root, 'target'), join(root, 'Поставки'));
    await expect(share.store(['Поставки', '42', 'Акт.txt'], upload)).rejects.toMatchObject({
      code: 'DOCUMENT_SHARE_UNAVAILABLE',
    });
  });

  it('сохраняет существующий файл при совпадении имени', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const path = ['Поставки', '42', 'Инвойс.txt'];
    await share.store(path, upload);
    await writeFile(join(root, ...path), 'Из Проводника');
    await expect(share.store(path, upload)).rejects.toMatchObject({ code: 'DOCUMENT_NAME_CONFLICT' });
    expect(await readFile(join(root, ...path), 'utf8')).toBe('Из Проводника');
  });

  it('проверяет идентификатор ресурса перед записью и чтением', async () => {
    const { root, upload } = await fixture();
    const identity = join(root, 'volume-id');
    const expected = '0'.repeat(32);
    await writeFile(identity, expected + '\n');
    const share = new MountedDocumentShare(root, identity);
    await writeFile(join(root, '.crm-smb-share'), '1'.repeat(32));
    const path = ['Рейсы', '12', 'Акт.txt'];
    await expect(share.store(path, upload)).rejects.toMatchObject({ code: 'DOCUMENT_SHARE_UNAVAILABLE' });
    await writeFile(join(root, '.crm-smb-share'), expected);
    await share.store(path, upload);
    expect(await readFile(join(root, ...path), 'utf8')).toBe('Из CRM');
  });

  it('при откате удаляет исходную загрузку и сохраняет файл, который уже изменили', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const path = ['Поставки', '42', 'Инвойс.txt'];
    const undo = await share.store(path, upload);
    await undo();
    await expect(readFile(join(root, ...path))).rejects.toMatchObject({ code: 'ENOENT' });
    const undoReupload = await share.store(path, upload);
    await writeFile(join(root, ...path), 'Новая версия из Проводника');
    await undoReupload();
    expect(await readFile(join(root, ...path), 'utf8')).toBe('Новая версия из Проводника');
  });

  it('при откате папки сохраняет существующие, подменённые и занятые каталоги', async () => {
    const { root, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const parent = ['Поставки', '42'];
    const path = join(root, ...parent);
    await mkdir(join(path, 'Старая'), { recursive: true });
    const cleanups: Array<() => Promise<void>> = [];
    for (const name of ['Старая', 'Новая', 'Занятая', 'Подменённая']) {
      await share.ensureFolder([...parent, name], async () => true, (cleanup) => cleanups.push(cleanup));
    }
    await writeFile(join(path, 'Занятая', 'Другой.txt'), 'Из Проводника');
    await rename(join(path, 'Подменённая'), join(path, 'Перенесённая'));
    await mkdir(join(path, 'Подменённая'));
    for (const cleanup of cleanups.reverse()) await cleanup();
    expect((await readdir(path)).sort()).toEqual(['Занятая', 'Перенесённая', 'Подменённая', 'Старая']);
    expect(await readFile(join(path, 'Занятая', 'Другой.txt'), 'utf8')).toBe('Из Проводника');
  });

  it('повторно принимает идентичную копию, сохраняя файл при откате и при конфликте версий', async () => {
    const { root, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const path = ['Рейсы', '12', 'Акт.txt'];
    const contents = Buffer.from('Копия');
    const source = async () =>
      (async function* () {
        yield contents;
      })();
    await expect(share.importFile(path, source, contents.byteLength - 1)).rejects.toMatchObject({
      code: 'DOCUMENT_SHARE_UNAVAILABLE',
    });
    await share.importFile(path, source, contents.byteLength);
    const undoRetry = await share.importFile(path, source, contents.byteLength);
    await undoRetry();
    expect(await readFile(join(root, ...path))).toEqual(contents);
    await writeFile(join(root, ...path), 'Изменили');
    await expect(share.importFile(path, source, contents.byteLength)).rejects.toMatchObject({
      code: 'DOCUMENT_NAME_CONFLICT',
    });
    expect(await readFile(join(root, ...path), 'utf8')).toBe('Изменили');
  });

  it('восстанавливает исходное имя при откате переименования и сохраняет чужой файл', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const folder = ['Карго', '8'];
    const source = [...folder, 'Старый.txt'];
    const target = join(root, ...folder, 'Новый.txt');
    await share.store(source, upload);
    await writeFile(target, 'Из Проводника');
    await expect(share.rename(source, 'Новый.txt', 'file')).rejects.toMatchObject({ code: 'DOCUMENT_NAME_CONFLICT' });
    expect(await readFile(target, 'utf8')).toBe('Из Проводника');
    expect(await readFile(join(root, ...source), 'utf8')).toBe('Из CRM');

    const change = await share.rename(source, 'Акт.txt', 'file');
    await change?.rollback();
    expect(await readFile(join(root, ...source), 'utf8')).toBe('Из CRM');
    await expect(readFile(join(root, ...folder, 'Акт.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('возвращает удалённый каталог при откате и сохраняет файлы, ещё не зарегистрированные в CRM', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const folder = ['Компании', '10', 'Акты'];
    const windowsPath = join(root, ...folder, 'Дополнение.txt');
    await share.store([...folder, 'Дополнение.txt'], upload);
    await expect(share.remove(folder, 'folder', new Set())).rejects.toMatchObject({ code: 'DOCUMENT_NAME_CONFLICT' });
    expect(await readFile(windowsPath, 'utf8')).toBe('Из CRM');

    const change = await share.remove(folder, 'folder', new Set(['Дополнение.txt']));
    await expect(readFile(windowsPath)).rejects.toMatchObject({ code: 'ENOENT' });
    await change?.rollback();
    expect(await readFile(windowsPath, 'utf8')).toBe('Из CRM');
  });
});
