/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { Application } from '@nocobase/server';
import { createServer } from 'node:http';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { ProcessDocumentsController } from '../ProcessDocumentsController';
import type { CatalogListQuery } from '../../../application/ReadCompanyFileCatalog';
import type { UploadProcessDocumentsInput } from '../../../application/UploadProcessDocuments';

const company = '/Компании/ООО «Море & К»';
const endpoint = '/api/processDocuments:webdav';
const example = 'test.key.signature';

const servers: Server[] = [];
const apps: Application[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const app of apps.splice(0)) await app.destroy();
});

async function setup() {
  const app = new Application({
    database: { dialect: 'sqlite', storage: ':memory:', logging: false },
    resourcer: { prefix: '/api/' },
    registerActions: false,
    skipSupervisor: true,
  });
  apps.push(app);
  const plugin = { app };
  const sections = { company: true, contracts: true, permits: true, ved: true };
  const access = { sectionPermissions: vi.fn(async () => ({ sections })) };
  const contract = { active: true };
  const open = vi.fn(async () => ({ content: Readable.from([Buffer.from('%PDF-abc')]) }));
  const attachment = { id: '60', title: 'Документ.pdf', file_size: 8 };
  const companyFileCatalog = {
    open,
    list: vi.fn(async (query: CatalogListQuery, page: number) => {
      if (query.kind === 'companies') {
        return {
          rows: page === 1 ? [{ id: '5', title: 'Другая' }] : [{ id: '10', title: 'ООО "Море & К"' }],
          total: 2,
        };
      }
      const rows =
        query.kind === 'contracts' && query.active === contract.active
          ? [{ id: '40', title: '2283' }]
          : query.kind === 'contractAttachments'
            ? [attachment]
            : query.kind === 'shipments'
              ? [{ id: '20', title: 'Поставка №5' }]
              : [];
      return { rows, total: rows.length };
    }),
    runFolders: async () => [
      { title: '2026', children: [{ title: 'Ноябрь', items: [{ id: '30', title: 'Рейс №7' }] }] },
    ],
  };
  const permitCatalog = {
    open: vi.fn(open),
    folders: async () => [
      { title: 'Архив', children: [{ title: 'Приостановлен', children: [{ title: '142', attachments: ['50'] }] }] },
    ],
    files: async () => [attachment],
  };
  const directory = {
    folders: [],
    files: [{ id: '7', title: 'Акт.txt', fileSize: 4, updatedAt: new Date(5000) }],
    permissions: { canWrite: true, canDelete: true, canRename: true },
    emptyRequestFolders: ['По запросу'],
    virtualFolderWrite: { 'По запросу': true, 'Учредительные документы': true },
  };
  const uploadFiles = {
    execute: vi.fn(async ({ files }: UploadProcessDocumentsInput) => {
      if (files.length) expect(await readFile(files[0].path, 'utf8')).toBe('test');
    }),
    replaceShared: vi.fn(),
  };
  const actions = {
    companyFileCatalog,
    permitCatalog,
    uploadFiles,
    list: { execute: vi.fn(async () => directory) },
    download: { execute: vi.fn(async () => ({ content: Readable.from([Buffer.from('test')]), size: 4 })) },
    deleteFile: { execute: vi.fn() },
    renameEntry: { execute: vi.fn() },
  };
  const args = [plugin, actions, {}, access, {}] as unknown as ConstructorParameters<typeof ProcessDocumentsController>;
  new ProcessDocumentsController(...args).register(true);
  app.resourceManager.use(
    async (ctx, next) => {
      if (ctx.getBearerToken() !== example) ctx.throw(401);
      ctx.state.currentUser = { id: 8 };
      ctx.state.currentRole = 'manager';
      await next();
    },
    { tag: 'test-authentication', before: 'auth' },
  );
  const server = createServer(app.callback()).listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  servers.push(server);
  const client = request(server);
  function dav(method: string, path: string, key = example) {
    const call = method === 'HEAD' ? client.head(endpoint) : client.post(endpoint);
    if (key) call.auth('crm', key);
    return call.set({
      'X-CRM-DAV-Method': method,
      'X-CRM-DAV-Path': encodeURI(path),
      'X-CRM-DAV-Host': 'localhost:8443',
    });
  }
  return { dav, actions, contract, sections, directory, client };
}

describe('WebDAV раздела «Файлы»', () => {
  it('объявляет поддерживаемые операции, требует ключ и передаёт роль в каталог', async () => {
    const { dav, actions, client } = await setup();
    await dav('OPTIONS', '/', '').expect(200).expect('DAV', '1');
    await dav('PROPFIND', '/', '').expect(401).expect('WWW-Authenticate', /Basic/);
    await dav('GET', '/', 'bad.key.signature').expect(401).expect('WWW-Authenticate', /Basic/);
    await client
      .post(endpoint)
      .set('Authorization', 'Bearer ' + example)
      .expect(404);
    await dav('LOCK', '/').expect(405);
    expect(actions.companyFileCatalog.list).not.toHaveBeenCalled();
    const root = await dav('PROPFIND', '/').expect(207);
    expect(root.text).toContain('Компании');
    const result = await dav('PROPFIND', '/Компании/').set('Depth', '1').expect(207);
    expect(result.text).toContain('ООО «Море &amp; К»');
    expect(result.text).toContain(encodeURIComponent('ООО «Море & К»').replace(/&/g, '&amp;'));
    expect(actions.companyFileCatalog.list).toHaveBeenLastCalledWith(
      { kind: 'companies' },
      2,
      expect.objectContaining({ userId: '8', roles: ['manager'], isRoot: false }),
    );
  });

  it('уважает Depth, запрошенные свойства и запреты на разделы', async () => {
    const { dav, sections, actions } = await setup();
    sections.contracts = false;
    const props = '<D:propfind xmlns:D="DAV:"><D:prop><D:displayname/><D:unknown/></D:prop></D:propfind>';
    const response = await dav('PROPFIND', company).set('Depth', '0').send(props).expect(207);
    expect(response.text).toContain('404 Not Found');
    expect(response.text).not.toContain('getlastmodified');
    expect(actions.list.execute).not.toHaveBeenCalled();
    const listing = await dav('PROPFIND', company).expect(207);
    expect(listing.text).not.toContain('Контракты');
    expect(listing.text).toContain('По запросу');
    await dav('PROPFIND', company + '/Контракты').expect(404);
    await dav('PROPFIND', '/').set('Depth', 'infinity').expect(403);
    await dav('PROPFIND', '/').send('<!DOCTYPE a><propfind xmlns="DAV:"><allprop/></propfind>').expect(400);
    await dav('GET', '/').set('X-CRM-DAV-Path', '/%2e%2e').expect(400);
    await dav('GET', '/').set('X-CRM-DAV-Path', '/a%2fb').expect(400);
  });

  it('открывает PDF из договора по актуальному статусу, обрабатывает HEAD и диапазоны', async () => {
    const { dav, contract, actions } = await setup();
    const path = company + '/Контракты/Действующий/2283/Документ.pdf';
    await dav('HEAD', path).expect(200).expect('Content-Length', '8');
    expect(actions.companyFileCatalog.open).not.toHaveBeenCalled();
    const result = await dav('GET', path).set('Range', 'bytes=1-3').expect(206).expect('Content-Range', 'bytes 1-3/8');
    expect(result.body.toString()).toBe('PDF');
    await dav('GET', path).set('Range', 'bytes=9-').expect(416);
    await dav('PUT', path).send('test').expect(403);
    await dav('DELETE', path).expect(403);
    contract.active = false;
    await dav('GET', path).expect(404);
    await dav('GET', path.replace('Действующий', 'Недействующий')).expect(200);
    expect(actions.companyFileCatalog.open).toHaveBeenLastCalledWith(
      '10',
      '40',
      '60',
      expect.objectContaining({ userId: '8' }),
    );
  });

  it('читает разрешения, рейсы и те же поставки по разрешённым путям', async () => {
    const { dav, actions } = await setup();
    await dav('GET', company + '/Разрешительные документы/Архив/Приостановлен/142/Документ.pdf').expect(200);
    expect(actions.permitCatalog.open).toHaveBeenCalledWith('10', '50', '60', expect.objectContaining({ userId: '8' }));
    for (const group of ['2026/Ноябрь/Рейс №7', 'Поставки без рейса']) {
      const file = company + '/ВЭД/' + group + '/Поставка №5/Акт.txt';
      await dav('GET', file).expect(200);
      await dav('PUT', file).send('test').expect(403);
      await dav('DELETE', file).expect(403);
    }
    expect(actions.list.execute).toHaveBeenCalledWith(expect.objectContaining({ shipmentId: '20' }));
    expect(actions.download.execute).toHaveBeenCalledTimes(2);
  });

  it('записывает в пустую системную папку, создаёт подпапки и проверяет формат файла', async () => {
    const { dav, actions } = await setup();
    const root = company + '/По запросу/Учредительные документы';
    await dav('PUT', root + '/Устав.txt')
      .send('test')
      .expect(201);
    const input = actions.uploadFiles.execute.mock.calls[0][0];
    expect(input.files[0].originalName).toBe('По запросу/Учредительные документы/Устав.txt');
    await expect(readFile(input.files[0].path)).rejects.toMatchObject({ code: 'ENOENT' });
    await dav('MKCOL', root + '/Архив').expect(201);
    expect(actions.uploadFiles.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ emptyFolders: ['По запросу/Учредительные документы/Архив'] }),
    );
    await dav('PUT', root + '/Устав.pdf')
      .send('test')
      .expect(400);
    await dav('PUT', company + '/Контракты/Действующий/2283/Доп. соглашение/Новое.txt')
      .send('test')
      .expect(201);
    expect(actions.uploadFiles.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ companyArea: 'contract:40', exactNames: true }),
    );
    expect(actions.uploadFiles.execute).toHaveBeenCalledTimes(3);
  });

  it('соблюдает условия записи, права удаления и границы папки при переименовании', async () => {
    const { dav, actions, directory } = await setup();
    const file = company + '/Акт.txt';
    const current = await dav('HEAD', file).expect(200);
    await dav('PUT', file).set('If-Match', '"outdated"').send('test').expect(412);
    await dav('PUT', file).set('If-None-Match', '*').send('test').expect(412);
    await dav('PUT', file).set('If-Match', current.headers.etag).send('test').expect(204);
    expect(actions.uploadFiles.replaceShared).toHaveBeenCalledTimes(1);
    await dav('MOVE', file).set('Destination', 'https://other.invalid/example.txt').expect(403);
    await dav('MOVE', file).set('Destination', '/outside.txt').expect(409);
    await dav('MOVE', file)
      .set('Destination', encodeURI('https://localhost:8443' + company + '/Работа.txt'))
      .expect(201);
    expect(actions.renameEntry.execute).toHaveBeenCalledWith(expect.objectContaining({ id: '7', title: 'Работа' }));
    directory.permissions.canDelete = false;
    await dav('DELETE', file).expect(403);
    await dav('PUT', file).send('test').expect(403);
    directory.permissions.canDelete = true;
    await dav('DELETE', file).expect(204);
    expect(actions.deleteFile.execute).toHaveBeenCalledWith(expect.objectContaining({ documentId: '7' }));
  });

  it('сохраняет доступ к каждому файлу с одинаковым отображаемым именем', async () => {
    const { dav, actions, directory } = await setup();
    directory.files.push({ id: '8', title: 'акт.txt', fileSize: 4, updatedAt: new Date(5000) });
    const content = await dav('PROPFIND', company).expect(207);
    expect(content.text).toContain('акт (2).txt');
    await dav('GET', company + '/акт (2).txt').expect(200);
    expect(actions.download.execute).toHaveBeenCalledWith(expect.objectContaining({ documentId: '8' }));
    await dav('PUT', company + '/акт (2).txt')
      .send('test')
      .expect(403);
    expect(actions.uploadFiles.replaceShared).not.toHaveBeenCalled();
  });
});
