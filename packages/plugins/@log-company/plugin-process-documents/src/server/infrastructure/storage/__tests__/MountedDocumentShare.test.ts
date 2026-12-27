/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
  truncate,
  utimes,
  lstat,
  open,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';
import { MountedDocumentShare, readSharedFileVersion } from '../MountedDocumentShare';

const beforeStat = vi.hoisted(() => vi.fn());
const afterOpen = vi.hoisted(() => vi.fn());
const beforeRename = vi.hoisted(() => vi.fn());
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      const file = await fs.open(...args);
      afterOpen(args[0], file);
      return file;
    },
    lstat: async (...args: Parameters<typeof fs.lstat>) => {
      await beforeStat(args[0]);
      return fs.lstat(...args);
    },
    rename: async (...args: Parameters<typeof fs.rename>) => {
      await beforeRename(args[0]);
      return fs.rename(...args);
    },
  };
});

const directories: string[] = [];

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'crm-share-'));
  directories.push(root);
  const upload = join(root, 'upload.txt');
  await writeFile(upload, 'Из CRM');
  return { root, upload, share: new MountedDocumentShare(root) };
}

afterEach(async () => {
  beforeStat.mockReset();
  afterOpen.mockReset();
  beforeRename.mockReset();
  await Promise.all(directories.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe('MountedDocumentShare', () => {
  it.each([false, true])('откатывает частичную запись, не затрагивая подмену, замена=%s', async (replace) => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const path = ['Поставки', '42', 'Документ.txt'];
    const replacement = join(root, 'replacement.txt');
    await writeFile(replacement, 'BBB');
    afterOpen.mockImplementation((name: string, file: FileHandle) => {
      if (!name.endsWith('/Документ.txt')) return;
      afterOpen.mockReset();
      vi.spyOn(file, 'writeFile').mockImplementationOnce(async () => {
        await file.write(Buffer.from('AAA'));
        if (replace) await rename(replacement, name);
        throw Object.assign(new Error('Write failed'), { code: 'EIO' });
      });
    });
    await expect(share.store(path, upload)).rejects.toMatchObject({ code: 'DOCUMENT_SHARE_UNAVAILABLE' });
    expect(await readdir(join(root, 'Поставки', '42'))).toEqual(replace ? ['Документ.txt'] : []);
    if (replace) expect(await readFile(join(root, ...path), 'utf8')).toBe('BBB');
  });

  it('копирует все блоки большого файла без перезаписи предыдущих', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const path = ['Поставки', '42', 'Документ.txt'];
    const content = Buffer.concat([Buffer.alloc(65536, 'A'), Buffer.alloc(65536, 'B'), Buffer.from('end')]);
    await writeFile(upload, content);
    const undo = await share.store(path, upload);
    expect((await readFile(join(root, ...path))).equals(content)).toBe(true);
    expect(await share.fileVersion(path)).toEqual(undo.version);
  });

  it('не удаляет чужой файл, подменивший копию MinIO до первого чтения её метаданных по пути', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const path = ['Поставки', '42', 'Документ.txt'];
    await writeFile(upload, 'BBB');
    beforeStat.mockImplementation(async (file: string) => {
      if (file.endsWith('/Документ.txt')) {
        beforeStat.mockReset();
        await rename(upload, file);
      }
    });
    await expect(share.importFile(path, async () => Readable.from([Buffer.from('AAA')]), 3)).rejects.toMatchObject({
      code: 'DOCUMENT_NAME_CONFLICT',
    });
    expect(await readFile(join(root, ...path), 'utf8')).toBe('BBB');
  });

  it('убирает собственную копию при сбое проверки пути после записи', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const path = ['Поставки', '42', 'Документ.txt'];
    beforeStat.mockImplementation((file: string) => {
      if (file.endsWith('/Документ.txt')) {
        beforeStat.mockReset();
        throw Object.assign(new Error('Read failed'), { code: 'EIO' });
      }
    });
    await expect(share.store(path, upload)).rejects.toMatchObject({ code: 'DOCUMENT_SHARE_UNAVAILABLE' });
    expect(await readdir(join(root, 'Поставки', '42'))).toEqual([]);
  });

  it.each(['file', 'folder'] as const)('возвращает %s при сбое проверки после перемещения', async (kind) => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const directory = ['Поставки', '42', 'Акты'];
    const path = [...directory, 'Документ.txt'];
    await share.store(path, upload);
    beforeStat.mockImplementation((file: string) => {
      if (file.endsWith('/entry')) {
        beforeStat.mockReset();
        throw Object.assign(new Error('Read failed'), { code: 'EIO' });
      }
    });
    await expect(share.remove(kind === 'file' ? path : directory, kind)).rejects.toMatchObject({
      code: 'DOCUMENT_SHARE_UNAVAILABLE',
    });
    expect(await readFile(join(root, ...path), 'utf8')).toBe('Из CRM');
    expect(await readdir(join(root, ...directory.slice(0, -1)))).toEqual(['Акты']);
    expect(await readdir(join(root, ...directory))).toEqual(['Документ.txt']);
  });

  it('не заменяет новый файл при ошибке проверки после перемещения', async () => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const directory = ['Поставки', '42'];
    const path = [...directory, 'Документ.txt'];
    await share.store(path, upload);
    let recovery = '';
    beforeStat.mockImplementation(async (file: string) => {
      if (file.endsWith('/entry')) {
        beforeStat.mockReset();
        recovery = file;
        await writeFile(join(root, ...path), 'Новая версия');
        throw Object.assign(new Error('Read failed'), { code: 'EIO' });
      }
    });
    await expect(share.remove(path, 'file')).rejects.toMatchObject({ code: 'DOCUMENT_NAME_CONFLICT' });
    expect(await readFile(join(root, ...path), 'utf8')).toBe('Новая версия');
    expect(await readFile(recovery, 'utf8')).toBe('Из CRM');
  });

  it('сравнивает все байты без inode, сохраняя позицию потока для скачивания', async () => {
    const { upload } = await fixture();
    const content = Buffer.alloc(65537, 'A');
    await writeFile(upload, content);
    await utimes(upload, 1700000000, 1700000000);
    const noInode = async () => Object.assign(await lstat(upload, { bigint: true }), { ino: BigInt(0) });
    const original = await readSharedFileVersion(upload, await noInode());
    content[65536] = 66;
    await writeFile(upload, content);
    await utimes(upload, 1700000000, 1700000000);
    const file = await open(upload, 'r');
    try {
      const replacement = await readSharedFileVersion(file, await noInode());
      expect(replacement).toMatchObject({ size: original.size, modified: original.modified });
      expect(replacement.identity).not.toBe(original.identity);
      expect(await file.readFile()).toEqual(content);
    } finally {
      await file.close();
    }
  });

  it.each(['file', 'folder'] as const)(
    'не удаляет файл, перезаписанный на месте перед перемещением %s',
    async (kind) => {
      const { root, upload, share } = await fixture();
      await writeFile(join(root, '.crm-smb-share'), '');
      const directory = ['Поставки', '42', 'Акты'];
      const path = [...directory, 'Документ.txt'];
      const target = join(root, ...path);
      await writeFile(upload, 'AAA');
      await share.store(path, upload);
      await utimes(target, 1700000000, 1700000000);
      const version = await share.fileVersion(path);
      const folderVersion = await share.folderVersion(directory);
      beforeRename.mockImplementationOnce(async () => {
        await writeFile(target, 'BBB');
        await utimes(target, 1700000000, 1700000000);
      });
      const removal =
        kind === 'file'
          ? share.remove(path, kind, undefined, version)
          : share.remove(directory, kind, new Set(['Документ.txt']), undefined, (current) => {
              if (current !== folderVersion)
                throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Папка изменена.');
            });
      await expect(removal).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
      expect(await readFile(target, 'utf8')).toBe('BBB');
      expect(await readdir(join(root, ...directory))).toEqual(['Документ.txt']);
    },
  );

  it.each(['file', 'folder'] as const)('сохраняет подменённый файл в отложенном удалении %s', async (kind) => {
    const { root, upload, share } = await fixture();
    await writeFile(join(root, '.crm-smb-share'), '');
    const directory = ['Поставки', '42', 'Акты'];
    const path = [...directory, 'Документ.txt'];
    await writeFile(upload, 'AAA');
    await share.store(path, upload);
    await utimes(join(root, ...path), 1700000000, 1700000000);
    const change =
      kind === 'file'
        ? await share.remove(path, kind, undefined, await share.fileVersion(path))
        : await share.remove(directory, kind, new Set(['Документ.txt']), undefined, (version) =>
            expect(version).toBeTruthy(),
          );
    if (!change?.recoveryId) throw new Error('Нет папки восстановления.');
    const staged =
      kind === 'file'
        ? join(root, ...directory, change.recoveryId, 'entry')
        : join(root, 'Поставки', '42', change.recoveryId, 'entry', 'Документ.txt');
    await writeFile(upload, 'BBB');
    await utimes(upload, 1700000000, 1700000000);
    await rename(upload, staged);
    await expect(change.commit()).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
    expect(await readFile(staged, 'utf8')).toBe('BBB');
  });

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
      await share.ensureFolder(
        [...parent, name],
        async () => true,
        (cleanup) => cleanups.push(cleanup),
      );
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
