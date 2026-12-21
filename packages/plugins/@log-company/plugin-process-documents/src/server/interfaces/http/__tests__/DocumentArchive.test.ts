/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import { Readable } from 'stream';
import { unzipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { archivePageSize, type ArchiveContents, type ArchiveNode } from '../../../../contracts/documentArchive';
import { ProcessDocumentsController } from '../ProcessDocumentsController';
import { documentZip } from '../../../infrastructure/storage/documentZip';
import { archivePlan } from '../documentArchive';
import type { ArchiveFile, ArchiveFolder } from '../../../application/ReadDocumentArchive';

const target = { path: ['company:22'] };

function folderContents(node: ArchiveNode) {
  if (node.kind !== 'folder' || !node.children) throw new Error('В архиве ожидалась папка с содержимым.');
  return node.children;
}

function firstFileId(root: ArchiveNode, folderIndex = 0) {
  const folder = folderContents(root)[folderIndex];
  const file = folderContents(folder)[0];
  if (file?.kind !== 'file') throw new Error('Первый элемент папки должен быть файлом.');
  return file.id;
}

async function unpack(stream: Readable) {
  const buffers: Uint8Array[] = [];
  for await (const part of stream) buffers.push(part);
  const zip = Buffer.concat(buffers);
  expect(zip.includes(Buffer.from('504b0606', 'hex'))).toBe(true);
  return unzipSync(zip);
}

function fixture() {
  type Action = (context: Context, next: Next) => Promise<void>;
  let actions: Record<string, Action> = {};
  const register = (config: { actions: Record<string, Action> }) => {
    actions = config.actions;
  };
  const plugin = { app: { resourceManager: { define: register, use: vi.fn() }, acl: { allow: vi.fn() } } };
  const rights = { canDownload: true };
  const download = vi.fn(async () => ({ content: Readable.from([Buffer.from('abc'), Buffer.from('абв')]), size: 9 }));
  const files = [{ id: '84', storageKey: 'secret', fileSize: 9, title: 'Счёт.pdf' }];
  const args = [
    plugin,
    {
      companyFileCatalog: { list: async () => ({ rows: [{ id: 22, title: 'Фирма' }], total: 1 }) },
      list: {
        execute: async ({ folderId }: { folderId: string | null }) => ({
          permissions: folderId === '42' ? { canDownload: false } : rights,
          folders: folderId
            ? []
            : [
                { id: '41', title: 'Папка' },
                { id: '42', title: 'Ограничено' },
              ],
          currentFolder: folderId ? { id: folderId } : null,
          files: folderId ? files : [{ id: '99', title: 'Другой.txt', fileSize: 10 }],
        }),
      },
      download: { execute: download },
    },
    {},
    { sectionPermissions: async () => ({ sections: { company: true } }) },
    {},
  ] as unknown as ConstructorParameters<typeof ProcessDocumentsController>;
  new ProcessDocumentsController(...args).register();
  async function call(action: string, body: unknown, method = 'POST', userId = 1) {
    const headers: Record<string, string> = {};
    const context = {
      method,
      request: { body },
      state: { currentUser: userId ? { id: userId } : null, currentRole: 'manager' },
      set: (key: string, value: string) => {
        headers[key] = value;
      },
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    } as unknown as Context;
    await actions[action](context, vi.fn());
    return { body: context.body, headers };
  }
  async function preview() {
    return (await call('archiveContents', target)).body as ArchiveContents;
  }
  return { call, preview, download, rights, files };
}

it('возвращает только метаданные и по выбору отдаёт ZIP с исходным путём и проверяемым содержимым', async () => {
  const { call, preview, download } = fixture();
  const data = await preview();
  expect(data.filename).toBe('Фирма.zip');
  expect(JSON.stringify(data)).not.toContain('secret');
  expect(download).not.toHaveBeenCalled();
  const selected = [firstFileId(data.root)];
  const result = await call('downloadArchive', { ...target, selected });
  expect(result.headers['Content-Type']).toBe('application/zip');
  expect(result.headers['Content-Disposition']).toContain(encodeURIComponent('Фирма.zip'));
  expect(result.headers['Cache-Control']).toContain('no-store');
  expect(download).not.toHaveBeenCalled();
  const archive = await unpack(result.body);
  expect(Object.keys(archive)).toEqual(['Фирма/Папка/Счёт.pdf']);
  expect(Buffer.from(archive['Фирма/Папка/Счёт.pdf']).toString()).toBe('abcабв');
  expect(download).toHaveBeenCalledOnce();
  expect(download).toHaveBeenCalledWith(
    expect.objectContaining({ documentId: '84', actor: expect.objectContaining({ roles: ['manager'] }) }),
  );
});

it('проверяет запреты, устаревшие ключи и смену прав до открытия файлов', async () => {
  const { call, preview, download, rights, files } = fixture();
  const { root } = await preview();
  const yes = firstFileId(root);
  const no = firstFileId(root, 1);
  const request = (...selected: string[]) => call('downloadArchive', { ...target, selected });
  await expect(request(yes, no)).rejects.toMatchObject({ status: 403 });
  await expect(request(root.id)).rejects.toMatchObject({ status: 409 });
  await expect(request(yes, yes)).rejects.toMatchObject({ status: 400 });
  rights.canDownload = false;
  await expect(request(yes)).rejects.toMatchObject({ status: 403 });
  rights.canDownload = true;
  files[0].fileSize = 20 * 1024 ** 3;
  const large = await preview();
  expect(large.root.totals?.bytes).toBe(20 * 1024 ** 3 + 10);
  await expect(request(yes)).rejects.toMatchObject({ status: 409 });
  await expect(request(firstFileId(large.root))).resolves.toMatchObject({
    headers: { 'Content-Type': 'application/zip' },
  });
  files.length = 0;
  await expect(request(yes)).rejects.toMatchObject({ status: 409 });
  expect(download).not.toHaveBeenCalled();
});

it('переиспользует список только у его владельца и перепроверяет выбор перед отправкой', async () => {
  const { call, preview, files, download } = fixture();
  const { root, snapshot } = await preview();
  expect(snapshot).toBeTruthy();
  const request = { ...target, snapshot };
  await expect(call('archiveContents', request, 'POST', 2)).rejects.toMatchObject({ status: 403 });
  Object.assign(files[0], { updatedAt: new Date('2026-11-24T12:00:00Z') });
  expect((await call('archiveContents', request)).body).toMatchObject({ root: { id: root.id } });
  expect((await preview()).root.id).not.toBe(root.id);
  await expect(
    call('downloadArchive', { ...request, rootId: root.id, selected: [folderContents(root)[0].id] }),
  ).rejects.toMatchObject({ status: 409 });
  expect(download).not.toHaveBeenCalled();
});

it('при изменениях в папке оставляет только выбранные и всё ещё доступные версии', () => {
  const file = (id: string, version = 1, canDownload = true): ArchiveFile => ({
    id,
    version,
    title: id + '.pdf',
    size: 12,
    kind: 'file',
    canDownload,
    open: vi.fn(),
  });
  const root: ArchiveFolder = {
    kind: 'folder',
    children: [file('a'), file('b'), file('c'), file('d')],
    id: 'root',
    title: 'Папка',
    canDownload: true,
  };
  const snapshot = archivePlan.snapshot(root);
  root.children.reverse();
  expect(archivePlan.snapshot(root).id).toBe(snapshot.id);
  root.children = [file('new'), file('d'), file('c', 1, false), file('a'), file('b', 2)];
  const plan = archivePlan.reconcile(root, snapshot, [snapshot.id], [folderContents(snapshot)[3].id], snapshot.id);
  expect(plan.skipped).toBe(2);
  expect(plan.entries.map((entry) => entry.path)).toEqual(['Папка/a.pdf']);
});

it('принимает только авторизованные запросы к доступным компаниям', async () => {
  const { call } = fixture();
  for (const action of ['archiveContents', 'downloadArchive']) {
    await expect(call(action, {}, 'GET')).rejects.toMatchObject({ status: 405 });
    await expect(call(action, {}, 'POST', 0)).rejects.toMatchObject({ status: 401 });
    await expect(call(action, { path: [] })).rejects.toMatchObject({ status: 400 });
  }
  await expect(call('archiveContents', { path: ['company:23'] })).rejects.toMatchObject({ status: 404 });
  await expect(call('archiveContents', { path: [...target.path, '../'] })).rejects.toMatchObject({ status: 404 });
});

it('пропускает пустые папки, очищает сегменты и разрешает коллизии имён при распаковке', async () => {
  const file = (id: string, title: string): ArchiveFile => ({
    id,
    title,
    kind: 'file',
    canDownload: true,
    open: async () => ({ content: Buffer.from(id) }),
  });
  const root: ArchiveFolder = {
    id: 'root',
    kind: 'folder',
    title: '..',
    canDownload: true,
    children: [
      file('a', 'Договор.PDF'),
      file('b', 'договор.pdf'),
      file('c', '../x\\z:evil'),
      { id: 'd', title: 'CON', kind: 'folder', canDownload: true, children: [] },
    ],
  };
  const plan = archivePlan.select(
    root,
    folderContents(archivePlan.describe(root).root).map((node) => node.id),
  );
  const result = await unpack(documentZip(plan.entries));
  expect(Object.keys(result)).toEqual(['_/Договор.PDF', '_/договор (2).pdf', '_/__x_z_evil']);
  expect(Buffer.from(result['_/договор (2).pdf']).toString()).toBe('b');
});

it('не завершает архив с обрезанным содержимым', async () => {
  const file: ArchiveFile = {
    id: 'a',
    title: 'a.txt',
    kind: 'file',
    canDownload: true,
    open: async () => ({ content: Buffer.from('a'), size: 2 }),
  };
  await expect(unpack(documentZip([{ path: 'a.txt', file }]))).rejects.toThrow('Размер документа изменился');
});

it('при отмене скачивания закрывает текущий источник и не начинает следующий', async () => {
  const request = new AbortController();
  const content = new Readable({
    read() {
      request.abort();
    },
  });
  const open = vi.fn(async () => ({ content }));
  const file: ArchiveFile = { id: 'a', title: 'a.txt', kind: 'file', canDownload: true, open };
  const zip = documentZip(
    [
      { path: 'a.txt', file },
      { path: 'b.txt', file },
    ],
    request.signal,
  );
  await expect(unpack(zip)).rejects.toMatchObject({ name: 'AbortError' });
  expect(content.destroyed).toBe(true);
  expect(open).toHaveBeenCalledOnce();
});

it('выбирает и снимает целые ветки, включая не загруженные в браузер страницы', async () => {
  const children: ArchiveFile[] = Array.from({ length: 10003 }, (_, index) => ({
    id: 'f' + index,
    title: index + '.txt',
    size: 3 * 1024 ** 2,
    kind: 'file',
    canDownload: index !== 2,
    open: vi.fn(),
  }));
  const root: ArchiveFolder = { kind: 'folder', children, id: 'many', title: 'Архив', canDownload: true };
  const page = archivePlan.describe(root).root;
  expect(page.children).toHaveLength(archivePageSize);
  expect(page.next).toBe(archivePageSize);
  expect(page.totals).toMatchObject({ available: 10002, blocked: 1, files: 10002 });
  const next = archivePlan.describe(root, page.next).root;
  expect(next.id).toBe(page.id);
  const [first] = folderContents(next);
  expect(first.title).toBe(archivePageSize + '.txt');
  const plan = archivePlan.select(root, [page.id], [first.id], page.id);
  expect(plan.entries).toHaveLength(10001);
  expect(plan.entries.map((item) => item.path)).not.toContain('Архив/2.txt');
  expect(plan.entries.map((item) => item.path)).not.toContain('Архив/' + archivePageSize + '.txt');
  expect(plan.entries.at(-1)?.path).toBe('Архив/10002.txt');
  expect(children[0].open).not.toHaveBeenCalled();
  children[2].canDownload = true;
  expect(() => archivePlan.select(root, [page.id], [], page.id)).toThrow('Содержимое папки изменилось');
  children[2].canDownload = false;
  children.pop();
  expect(() => archivePlan.select(root, [page.id], [], page.id)).toThrow('Содержимое папки изменилось');
});
