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
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';
import { DocumentIntegrity } from '../../../application/DocumentIntegrity';
import { DocumentArchiveTickets } from '../DocumentArchiveTickets';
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
    processFolders: async () => [
      {
        title: '2026',
        id: '2026',
        children: [
          {
            title: 'Ноябрь',
            id: '2026-11',
            children: [
              {
                title: 'Процесс №1',
                id: 'process-1',
                items: [{ id: '30', title: 'ТС №7' }],
                cards: [{ id: '20', title: 'ДТ №1' }],
              },
            ],
          },
        ],
      },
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
      return { folders: [], files: [] };
    }),
    replaceShared: vi.fn(),
    updateSharedProperties: vi.fn(),
  };
  const actions = {
    integrity: {
      assertAdmin: DocumentIntegrity.prototype.assertAdmin,
      repair: vi.fn(async (_actor: unknown, _id: string, _version: string, action: { file: { path: string } }) => {
        expect(await readFile(action.file.path, 'utf8')).toBe('CRM');
      }),
    },
    companyFileCatalog,
    permitCatalog,
    uploadFiles,
    preview: {
      open: vi.fn(async () => ({ filename: 'Акт.txt', size: 4, content: Readable.from([Buffer.from('test')]) })),
    },
    list: { execute: vi.fn(async () => directory) },
    download: { execute: vi.fn(async () => ({ content: Readable.from([Buffer.from('test')]), size: 4 })) },
    deleteFile: { execute: vi.fn() },
    renameEntry: { execute: vi.fn() },
  };
  const tickets = new DocumentArchiveTickets();
  tickets.register(plugin as unknown as Parameters<typeof tickets.register>[0]);
  const args = [plugin, actions, {}, access, {}, tickets] as unknown as ConstructorParameters<
    typeof ProcessDocumentsController
  >;
  new ProcessDocumentsController(...args).register(true);
  const session = { id: 8, role: 'manager' };
  app.resourceManager.use(
    async (ctx, next) => {
      if (ctx.getBearerToken() !== example) ctx.throw(401);
      ctx.state.currentUser = { id: session.id };
      ctx.state.currentRole = session.role;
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
  return { dav, actions, contract, sections, directory, client, session };
}

it('принимает проверенную копию через форму администратора и очищает временный файл', async () => {
  const { client, actions, session } = await setup();
  const version = 'a'.repeat(64);
  const send = () =>
    client
      .post('/api/processDocuments:restoreMissing')
      .set('Authorization', 'Bearer ' + example)
      .field('documentId', '42')
      .field('version', version)
      .field('filePaths', JSON.stringify(['Копия.txt']))
      .attach('files', Buffer.from('CRM'), 'upload');
  await send().expect(403);
  expect(actions.integrity.repair).not.toHaveBeenCalled();
  session.role = 'root';
  await send().expect(200);
  expect(actions.integrity.repair).toHaveBeenCalledWith(expect.objectContaining({ isRoot: true }), '42', version, {
    kind: 'restore',
    file: expect.objectContaining({ originalName: 'Копия.txt', size: 3, mimeType: 'text/plain' }),
  });
  await expect(readFile(actions.integrity.repair.mock.calls[0][3].file.path)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('очищает временные файлы загрузки после сохранения и отказа в доступе', async () => {
  const { client, actions } = await setup();
  const send = () =>
    client
      .post('/api/processDocuments:uploadFiles')
      .set('Authorization', 'Bearer ' + example)
      .field('draft_token', '0123456789abcdef')
      .field('filePaths', JSON.stringify(['Копия.txt']))
      .attach('files', Buffer.from('test'), 'upload');
  await send().expect(200);
  actions.uploadFiles.execute.mockRejectedValueOnce(
    new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа.'),
  );
  await send().expect(403);
  expect(actions.uploadFiles.execute).toHaveBeenCalledTimes(2);
  for (const [input] of actions.uploadFiles.execute.mock.calls) {
    expect(input.draftToken).toBe('0123456789abcdef');
    expect(input.files[0]).toMatchObject({ originalName: 'Копия.txt', size: 4, mimeType: 'text/plain' });
    await expect(readFile(input.files[0].path)).rejects.toMatchObject({ code: 'ENOENT' });
  }
});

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
    const root = await dav('PROPFIND', '/').set('Depth', '0').expect(207);
    expect(root.text).toContain('<D:displayname>CRM</D:displayname>');
    expect(actions.companyFileCatalog.list).not.toHaveBeenCalled();
    const top = await dav('PROPFIND', '/').set('Depth', '1').expect(207);
    expect(top.text).toContain('Компании');
    expect(top.text).toContain('ВЭД');
    expect(top.text).not.toContain('Другая');
    const result = await dav('PROPFIND', '/Компании').set('Depth', '1').expect(207);
    expect(result.text).toContain('<D:displayname>Другая</D:displayname>');
    expect(result.text).toContain('<D:displayname>ООО «Море &amp; К»</D:displayname>');
    expect(result.text).toContain(
      '<D:href>/' + company.slice(1).split('/').map(encodeURIComponent).join('/') + '/</D:href>',
    );
    expect(actions.list.execute).not.toHaveBeenCalled();
    expect(actions.companyFileCatalog.list).toHaveBeenLastCalledWith(
      { kind: 'companies' },
      2,
      expect.objectContaining({ userId: '8', roles: ['manager'], isRoot: false }),
    );
  });

  it('показывает ВЭД независимо от компаний и запрещает запись в корень', async () => {
    const { dav, actions, sections } = await setup();
    actions.companyFileCatalog.list.mockResolvedValue({ rows: [], total: 0 });
    const vedOnly = await dav('PROPFIND', '/').expect(207);
    expect(vedOnly.text).toContain('ВЭД');
    expect(vedOnly.text).not.toContain('Компании');
    sections.ved = false;
    await dav('PROPFIND', '/ВЭД').expect(404);
    const root = await dav('PROPFIND', '/').expect(207);
    expect(root.text.match(/<D:response>/g)).toHaveLength(1);
    expect(root.text).toContain('<D:href>/</D:href>');
    await dav('PROPFIND', company).expect(404);
    await dav('MKCOL', '/Новая папка').expect(403);
    await dav('PUT', '/Файл.txt').send('test').expect(403);
    expect(actions.uploadFiles.execute).not.toHaveBeenCalled();
  });

  it('сохраняет независимые разделы на диске при пропаже сетевой папки и блокирует запись в неё', async () => {
    const { dav, actions, directory } = await setup();
    Object.assign(directory, {
      files: [],
      storageIssue: 'missingFolder',
      permissions: { canWrite: false, canDelete: false, canRename: false },
    });
    const listing = await dav('PROPFIND', company).expect(207);
    expect(actions.list.execute).toHaveBeenCalledWith(expect.objectContaining({ companyId: '10' }), true);
    expect(listing.text).toContain('Контракты');
    expect(listing.text).not.toContain('ВЭД');
    expect(listing.text).not.toContain('Акт.txt');
    await dav('PUT', company + '/Акт.txt')
      .send('test')
      .expect(403);
    expect(actions.uploadFiles.execute).not.toHaveBeenCalled();
    await dav('PROPFIND', company + '/Контракты').expect(207);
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

  it('читает разрешения, машины и те же поставки по разрешённым путям', async () => {
    const { dav, actions } = await setup();
    await dav('GET', company + '/Разрешительные документы/Архив/Приостановлен/142/Документ.pdf').expect(200);
    expect(actions.permitCatalog.open).toHaveBeenCalledWith('10', '50', '60', expect.objectContaining({ userId: '8' }));
    await dav('PROPFIND', company + '/ВЭД').expect(404);
    for (const group of ['ТС №7', 'ДТ №1']) {
      const file = '/ВЭД/2026/Ноябрь/Процесс №1/' + group + '/Акт.txt';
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
    const alias = await dav('PROPFIND', company + '/акт (2).txt').expect(207);
    expect(alias.text).toContain('<D:supportedlock></D:supportedlock>');
    expect(alias.text).toContain('>00000021</Win32FileAttributes>');
    await dav('LOCK', company + '/акт (2).txt')
      .send(lockBody)
      .expect(403);
    await dav('GET', company + '/акт (2).txt').expect(200);
    expect(actions.download.execute).toHaveBeenCalledWith(expect.objectContaining({ documentId: '8' }));
    await dav('PUT', company + '/акт (2).txt')
      .send('test')
      .expect(403);
    expect(actions.uploadFiles.replaceShared).not.toHaveBeenCalled();
  });
});

const lockBody = `<?xml version="1.0" encoding="utf-8"?>
<D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope>
<D:locktype><D:write/></D:locktype><D:owner><D:href>Windows</D:href></D:owner></D:lockinfo>`;

const update = (properties: string) =>
  `<D:propertyupdate xmlns:D="DAV:" xmlns:Z="urn:schemas-microsoft-com:">
    <D:set><D:prop>${properties}</D:prop></D:set>
  </D:propertyupdate>`;
const attributes = '<Z:Win32FileAttributes>00000020</Z:Win32FileAttributes>';
const timestamp = 'Thu, 17 Dec 2026 01:55:00 GMT';

describe('Блокировки WebDAV в Проводнике', () => {
  const file = company + '/Акт.txt';

  it('принимает свойства Проводника до и после записи содержимого и возвращает их при чтении', async () => {
    const { dav, actions, directory } = await setup();
    await dav('OPTIONS', '/', '').expect('Allow', /PROPPATCH/);
    const lock = await dav('LOCK', file).send(lockBody).expect(200);
    const condition = '(' + lock.headers['lock-token'] + ')';
    const patch = (body: string) => dav('PROPPATCH', file).set('If', condition).send(update(body));
    const first = await patch(attributes).expect(207);
    expect(first.text).toContain('HTTP/1.1 200 OK');
    expect(first.text).toContain(encodeURI(file).replace('&', '%26'));
    expect(first.text).toContain('Win32FileAttributes');
    expect(actions.uploadFiles.updateSharedProperties).toHaveBeenCalledWith(
      expect.objectContaining({ id: '7' }),
      { attributes: 32 },
      expect.objectContaining({ userId: '8' }),
    );
    await dav('HEAD', file).expect(200);
    await dav('PUT', file).set('If', condition).send('test').expect(204);
    const dates = ['Win32CreationTime', 'Win32LastAccessTime', 'Win32LastModifiedTime']
      .map((field) => `<Z:${field}>${timestamp}</Z:${field}>`)
      .join('');
    await patch(dates).expect(207);
    const iso = new Date(timestamp).toISOString();
    expect(actions.uploadFiles.updateSharedProperties.mock.calls[1][1]).toEqual({
      created: iso,
      accessed: iso,
      modified: iso,
    });
    await dav('UNLOCK', file).set('Lock-Token', lock.headers['lock-token']).expect(204);
    Object.assign(directory.files[0], {
      fileProperties: { created: iso, accessed: iso, modified: iso, attributes: 0x22, contentModifiedAt: 5000 },
    });
    const listing = await dav('PROPFIND', file).expect(207);
    expect(listing.text).toContain('>00000022</Win32FileAttributes>');
    expect(listing.text).toContain('>' + timestamp + '</Win32LastAccessTime>');
    expect(listing.text).toContain('<D:creationdate>' + iso + '</D:creationdate>');
    expect(listing.text).toContain('<D:getlastmodified>' + timestamp + '</D:getlastmodified>');
    await dav('GET', file).expect(200).expect('Last-Modified', timestamp);
    directory.files[0].updatedAt = new Date(6000);
    await dav('HEAD', file).expect(200).expect('Last-Modified', new Date(6000).toUTCString());
    await dav('PROPPATCH', file)
      .send(
        '<propertyupdate xmlns="DAV:"><remove><prop><Win32FileAttributes xmlns="urn:schemas-microsoft-com:"/></prop></remove></propertyupdate>',
      )
      .expect(207);
    expect(actions.uploadFiles.updateSharedProperties.mock.calls[2][1]).toEqual({ attributes: null });
    expect(actions.deleteFile.execute).not.toHaveBeenCalled();
  });

  it('не применяет часть запроса при защищённых и ошибочных свойствах', async () => {
    const { dav, actions } = await setup();
    const patch = (body: string) => dav('PROPPATCH', file).send(body);
    const denied = await patch(update(attributes + '<D:getetag>fake</D:getetag>')).expect(207);
    expect(denied.text).toContain('HTTP/1.1 403 Forbidden');
    expect(denied.text).toContain('HTTP/1.1 424 Failed Dependency');
    expect(denied.text).not.toContain('200 OK');
    await patch(update('<Z:Win32LastModifiedTime>yesterday</Z:Win32LastModifiedTime>')).expect(400);
    await patch(update('<Z:Win32FileAttributes>00000010</Z:Win32FileAttributes>')).expect(400);
    await patch(update(attributes + attributes)).expect(400);
    await patch(update('<Z:Win32CreationTime><D:prop/></Z:Win32CreationTime>')).expect(400);
    await patch('<!DOCTYPE x>' + update(attributes)).expect(400);
    await patch(update(' '.repeat(17000))).expect(413);
    await patch('<broken>').expect(400);
    expect(actions.uploadFiles.updateSharedProperties).not.toHaveBeenCalled();
  });

  it('защищает свойства теми же правами, версией и блокировкой, что и содержимое', async () => {
    const { dav, actions, directory } = await setup();
    const body = update(attributes);
    await dav('PROPPATCH', file, '').send(body).expect(401);
    await dav('PROPPATCH', company + '/Нет.txt')
      .send(body)
      .expect(404);
    await dav('PROPPATCH', company).send(body).expect(403);
    await dav('PROPPATCH', file).set('If-Match', '"other"').send(body).expect(412);
    directory.permissions.canDelete = false;
    await dav('PROPPATCH', file).send(body).expect(403);
    directory.permissions.canDelete = true;
    await dav('LOCK', file).send(lockBody).expect(200);
    await dav('PROPPATCH', file).send(body).expect(423);
    await dav('PROPPATCH', file).set('If', '(<opaquelocktoken:wrong>)').send(body).expect(412);
    expect(actions.uploadFiles.updateSharedProperties).not.toHaveBeenCalled();
  });

  it('не блокирует для записи файл с преобразованным именем, сохраняя чтение и переименование', async () => {
    const { dav, actions, directory } = await setup();
    directory.files[0].title = 'Отчёт "А".txt';
    const path = company + '/Отчёт «А».txt';
    const listing = await dav('PROPFIND', company).expect(207);
    expect(listing.text).toContain('<D:supportedlock></D:supportedlock>');
    await dav('GET', path).expect(200);
    await dav('LOCK', path).send(lockBody).expect(403);
    await dav('PUT', path).send('test').expect(403);
    expect(actions.uploadFiles.replaceShared).not.toHaveBeenCalled();
    await dav('MOVE', path).set('Destination', encodeURI(file)).expect(201);
    expect(actions.renameEntry.execute).toHaveBeenCalledWith(expect.objectContaining({ id: '7', title: 'Акт' }));
  });

  it('создаёт пустой TXT, блокирует, продлевает, записывает текст и освобождает файл', async () => {
    const { dav, actions, directory } = await setup();
    const title = 'Новый текстовый документ.txt';
    const path = company + '/' + title;
    await dav('OPTIONS', path, '').expect('Allow', /LOCK, UNLOCK/);
    actions.uploadFiles.execute.mockImplementationOnce(async ({ files }) => {
      expect(files[0]).toMatchObject({ originalName: title, size: 0, mimeType: 'text/plain' });
      expect(await readFile(files[0].path, 'utf8')).toBe('');
      directory.files.push({ id: '98', title, fileSize: 0, updatedAt: new Date(5000) });
      return { folders: [], files: [] };
    });
    await dav('PROPFIND', path).set('Depth', '0').expect(404);
    await dav('PUT', path).set('If-None-Match', '*').set('Content-Length', '0').expect(201);
    const locked = await dav('LOCK', path).set('Depth', '0').set('Timeout', 'Second-90').send(lockBody).expect(200);
    const token = locked.headers['lock-token'];
    expect(token).toMatch(/^<opaquelocktoken:[a-f0-9-]+>$/);
    expect(locked.text).toContain(token.slice(1, -1));
    expect(locked.text).toContain('Second-90');
    const listing = await dav('PROPFIND', company).expect(207);
    expect(listing.text).toContain('<D:supportedlock>');
    expect(listing.text).toContain('<D:activelock>');
    expect(listing.text).not.toContain('opaquelocktoken:');
    const refresh = await dav('LOCK', path)
      .set('If', '(' + token + ')')
      .set('Timeout', 'Second-120')
      .expect(200);
    expect(refresh.text).toContain('Second-120');
    expect(refresh.text).toContain(token.slice(1, -1));
    await dav('HEAD', path)
      .set('If', '(' + token + ')')
      .expect(200);
    await dav('HEAD', path).set('If', '(<opaquelocktoken:wrong>)').expect(412);
    await dav('PUT', path)
      .set('If', '<https://localhost:8443' + encodeURI(path) + '> (' + token + ')')
      .send('test')
      .expect(204);
    expect(actions.uploadFiles.replaceShared).toHaveBeenCalledWith(
      expect.objectContaining({ id: '98' }),
      expect.objectContaining({ size: 4, originalName: title }),
      expect.objectContaining({ userId: '8' }),
    );
    await dav('UNLOCK', path).set('Lock-Token', token).expect(204);
    await dav('PUT', path)
      .set('If', '(' + token + ')')
      .send('test')
      .expect(412);
    await dav('PUT', path).send('test').expect(204);
    expect((await dav('PROPFIND', path)).text).not.toContain('<D:activelock>');
  });

  it('не разрешает чужую запись, снятие или перенос блокировки и повторно проверяет права', async () => {
    const { dav, actions, session, directory } = await setup();
    const lock = await dav('LOCK', file).send(lockBody).expect(200);
    const token = lock.headers['lock-token'];
    await dav('LOCK', file).send(lockBody).expect(423);
    await dav('PUT', file).send('test').expect(423);
    await dav('MOVE', file)
      .set('Destination', encodeURI(company + '/Копия.txt'))
      .expect(423);
    await dav('DELETE', file).expect(423);
    await dav('PUT', file).set('If', '(<opaquelocktoken:wrong>)').send('test').expect(412);
    await dav('PUT', file)
      .set('If', '</another> (' + token + ')')
      .send('test')
      .expect(412);
    await dav('PUT', file)
      .set('If', '(Not ' + token + ')')
      .send('test')
      .expect(412);
    await dav('PUT', file)
      .set('If', '(' + token + ')')
      .set('If-Match', '"outdated"')
      .send('test')
      .expect(412);
    await dav('UNLOCK', file).set('Lock-Token', '<opaquelocktoken:wrong>').expect(409);
    session.id = 9;
    await dav('GET', file).expect(200);
    await dav('PUT', file)
      .set('If', '(' + token + ')')
      .send('test')
      .expect(423);
    await dav('LOCK', file)
      .set('If', '(' + token + ')')
      .expect(423);
    await dav('UNLOCK', file).set('Lock-Token', token).expect(403);
    session.id = 8;
    directory.permissions.canDelete = false;
    await dav('PUT', file)
      .set('If', '(' + token + ')')
      .send('test')
      .expect(403);
    expect(actions.uploadFiles.replaceShared).not.toHaveBeenCalled();
    expect(actions.deleteFile.execute).not.toHaveBeenCalled();
    expect(actions.renameEntry.execute).not.toHaveBeenCalled();
  });

  it('исключает одновременный захват файла и защищает родительскую папку до снятия блокировки', async () => {
    const { dav, directory } = await setup();
    Object.assign(directory, {
      folders: [{ id: '32', title: 'Проба', canDelete: true, canRename: true }],
      currentFolder: { id: '32' },
    });
    const parent = company + '/Проба';
    const path = parent + '/Акт.txt';
    const attempts = await Promise.all([dav('LOCK', path).send(lockBody), dav('LOCK', path).send(lockBody)]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([200, 423]);
    const token = attempts.find(({ status }) => status === 200)?.headers['lock-token'];
    if (!token) throw new Error('В успешном ответе LOCK отсутствует заголовок Lock-Token.');
    await dav('DELETE', parent).expect(423);
    await dav('MOVE', parent)
      .set('Destination', encodeURI(company + '/Новое'))
      .expect(423);
    await dav('UNLOCK', path).set('Lock-Token', token).expect(204);
    await dav('MOVE', parent)
      .set('Destination', encodeURI(company + '/Новое'))
      .expect(201);
  });

  it('отклоняет недопустимые блокировки и освобождает файл после тайм-аута', async () => {
    const { dav } = await setup();
    await dav('LOCK', file, '').send(lockBody).expect(401);
    await dav('LOCK', company + '/Нет.txt')
      .send(lockBody)
      .expect(404);
    await dav('LOCK', company + '/Контракты/Действующий/2283/Документ.pdf')
      .send(lockBody)
      .expect(403);
    await dav('LOCK', file).send('<!DOCTYPE a><lockinfo xmlns="DAV:"/>').expect(400);
    await dav('LOCK', file).send(lockBody.replace('exclusive', 'shared')).expect(400);
    await dav('LOCK', file).send('x'.repeat(70000)).expect(413);
    const { headers } = await dav('LOCK', file).set('Timeout', 'Second-1').send(lockBody).expect(200);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000);
    try {
      await dav('LOCK', file)
        .set('If', '(' + headers['lock-token'] + ')')
        .expect(412);
      await dav('PUT', file).send('test').expect(204);
    } finally {
      now.mockRestore();
    }
  });
});

it('принимает разовый POST браузера через авторизацию CRM и заново проверяет права пользователя', async () => {
  const { client, directory, sections, session } = await setup();
  Object.assign(sections, { permits: false, ved: false, contracts: false });
  Object.assign(directory.permissions, { canDownload: true });
  const path = ['company:10'];
  const post = (name: string) => client.post('/api/processDocuments:' + name).set('Authorization', 'Bearer ' + example);
  const preview = await post('archiveContents').send({ path }).expect(200);
  const rootId = preview.body.data.root.id;
  const prepare = async () => {
    const { body } = await post('prepareArchive')
      .send({ path, selected: [rootId], rootId })
      .expect(200);
    expect(JSON.stringify(body)).not.toContain(example);
    expect(body.data.ticket).toHaveLength(43);
    return body.data.ticket;
  };
  const submit = (ticket: string) => client.post('/api/processDocuments:downloadArchive').type('form').send({ ticket });
  const ticket = await prepare();
  await post('prepareDownload')
    .send({ source: 'attachment', collection: 'users', recordId: '1', attachmentId: '2' })
    .expect(400);
  const single = await post('prepareDownload').send({ source: 'document', documentId: '7' }).expect(200);
  const key = single.body.data.ticket;
  await post('downloadStatus')
    .send({ ticket: key })
    .expect(200)
    .expect(({ body }) => expect(body.data.status).toBe('pending'));
  await submit(key)
    .expect(200)
    .expect('Content-Type', /application\/octet-stream/)
    .expect(({ body }) => expect(Buffer.from(body).toString()).toBe('test'));
  await submit(key).expect(403);
  await post('downloadStatus')
    .send({ ticket: key })
    .expect(200)
    .expect(({ body }) => expect(body.data.status).toBe('done'));
  session.id = 9;
  await post('downloadStatus').send({ ticket: key }).expect(404);
  session.id = 8;
  await submit(ticket)
    .expect(200)
    .expect('Content-Type', /application\/zip/)
    .expect('X-Accel-Buffering', 'no');
  await submit(ticket).expect(403);
  const switched = await prepare();
  session.role = 'other';
  await submit(switched).expect(403);
  const revoked = await prepare();
  Object.assign(directory.permissions, { canDownload: false });
  await submit(revoked).expect(403);
});
