/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { maxArchiveDepth } from '../../../contracts/documentArchive';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { DocumentDrive } from '../DocumentDrive';
import { ReadDocumentArchive, type ArchiveFolder } from '../ReadDocumentArchive';
import type { ListProcessDocuments, ListProcessDocumentsInput } from '../ListProcessDocuments';
import type { CatalogListQuery } from '../ReadCompanyFileCatalog';

const actor = { userId: '4', isRoot: false, authorizationContext: {} };
const company = 'company:10';
const run = ['ved', 'processGroup:2026', 'processGroup:2026-11', 'processGroup:process-1'];
const cargo = [...run, 'run:7', 'shipment:8', 'folder:2'];
const contract = [company, 'contracts:10', 'contractStatus:true', 'contract:40'];
const permit = [company, 'permits:10', 'permitGroup:active', 'permitGroup:145'];
const stream = { filename: 'Акт.txt', content: 'abc', size: 3, mimeType: 'text/plain' };
const record = { createdById: null, shipmentId: null, draftToken: null };
const folder = (id: string, title: string) => ({
  ...record,
  id,
  title,
  parentFolderId: null,
  canWrite: false,
  canRename: false,
  canDelete: false,
});
const file = (id: string) => ({
  ...record,
  id,
  title: 'Акт.txt',
  originalFilename: 'Акт.txt',
  folderId: null,
  storageKey: 'secret',
  mimeType: stream.mimeType,
  fileSize: stream.size,
});

type Listing = Awaited<ReturnType<ListProcessDocuments['execute']>>;

function setup() {
  const sections = {
    allFiles: false,
    company: true,
    contracts: true,
    contractsActive: true,
    permits: true,
    ved: true,
    corporate: true,
    requests: true,
  };
  const attachment = { id: '60', title: 'Документ.pdf', file_size: 8, canDownload: true };
  const openContract = vi.fn(async () => stream);
  const openPermit = vi.fn(async () => stream);
  const download = vi.fn(async () => stream);
  const catalog = vi.fn(async (query: CatalogListQuery, page: number) => {
    if (query.kind === 'companies') {
      return { rows: page === 1 ? [{ id: '5', title: 'Другая' }] : [{ id: '10', title: 'Море' }], total: 2 };
    }
    const rows =
      query.kind === 'contracts' && query.active
        ? [{ id: '40', title: '2283' }]
        : query.kind === 'contractAttachments'
          ? [attachment]
          : query.kind === 'shipments' && query.runId === '7'
            ? [{ id: '8', title: 'Поставка №5' }]
            : [];
    return { rows, total: rows.length };
  });
  const orders = vi.fn(async () => [{ id: '30', title: 'КГ-30' }]);
  const rights = {
    canDownload: true,
    canRead: true,
    canWrite: false,
    canRename: false,
    canDelete: false,
    canManageAccess: false,
  };
  const branch = folder('1', 'Мои документы');
  const department = folder('2', 'Карго');
  const empty = folder('3', 'Пустая');
  async function original(scope: ListProcessDocumentsInput): Promise<Listing> {
    const base = { folders: [], files: [], breadcrumbs: [], currentFolder: null, permissions: rights };
    if (scope.cargoOrderId) return { ...base, files: [file('44')] };
    if (scope.shipmentId)
      return scope.folderId ? { ...base, currentFolder: department } : { ...base, folders: [department] };
    if (scope.companyArea !== 'company') return base;
    if (!scope.folderId)
      return {
        ...base,
        folders: [branch, empty],
        files: [file('22')],
        emptyRequestFolders: ['По запросу'],
        virtualFolderWrite: { 'Учредительные документы': false },
      };
    if (scope.folderId === '3') return { ...base, currentFolder: empty };
    return { ...base, currentFolder: branch, files: [file('11')], permissions: { ...rights, canDownload: false } };
  }
  const list = vi.fn(original);
  const drive = new DocumentDrive(
    {
      companyFileCatalog: {
        list: catalog,
        open: openContract,
        processFolders: async () =>
          sections.ved
            ? [
                {
                  id: '2026',
                  title: '2026',
                  children: [
                    {
                      id: '2026-11',
                      title: 'Ноябрь',
                      children: [
                        {
                          id: 'process-1',
                          title: 'Процесс №1',
                          items: [{ id: '7', title: 'ТС №7', cards: [{ id: '8', title: 'ДТ №1' }] }],
                        },
                      ],
                    },
                  ],
                },
              ]
            : [],
      },
      permitCatalog: {
        folders: async () => [
          { id: 'active', title: 'В работе', children: [{ id: '145', title: '145', attachments: ['50'] }] },
        ],
        files: async () => [attachment],
        open: openPermit,
      },
      list: { execute: list },
      download: { execute: download },
    },
    async () => ({ sections, canManageAccess: false }),
    actor,
    orders,
  );
  const archive = new ReadDocumentArchive(drive);
  return {
    read: (path: string[]) => archive.execute({ path }),
    sections,
    attachment,
    download,
    openPermit,
    openContract,
    list,
    orders,
    original,
  };
}

function findFile(folder: ArchiveFolder) {
  const file = folder.children.find((entry) => entry.kind === 'file');
  if (!file || file.kind !== 'file') throw new Error('В папке нет файла');
  return file;
}

describe('Содержимое архива файлового менеджера', () => {
  it('показывает только видимые ветки, различает просмотр и скачивание и не читает файлы до выдачи', async () => {
    const { read, sections, download } = setup();
    sections.ved = false;
    sections.permits = false;
    sections.contracts = false;
    const root = await read([company]);
    expect(root.children.map(({ title, canDownload }) => [title, canDownload])).toEqual([
      ['Мои документы', false],
      ['Пустая', false],
      ['По запросу', false],
      ['Акт.txt', true],
    ]);
    expect(JSON.stringify(root)).not.toContain('secret');
    const denied = await read([company, 'folder:1']);
    expect(denied.id).toBe(root.children[0].id);
    await expect(findFile(denied).open()).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(download).not.toHaveBeenCalled();
    await expect(findFile(root).open()).resolves.toMatchObject({ content: 'abc' });
    expect(download).toHaveBeenCalledWith({ documentId: '22', actor, draftToken: null });
    await expect(read([company, 'virtual:requests', 'virtual:corporate'])).resolves.toMatchObject({
      title: 'Учредительные документы',
      children: [],
      empty: true,
      canDownload: false,
    });
  });

  it('проверяет актуальный статус, родителя и право скачивания каждого вложения', async () => {
    const { read, openPermit, openContract, list, attachment, sections } = setup();
    const permits = await read(permit);
    expect(list).not.toHaveBeenCalled();
    const contracts = await read(contract);
    expect(contracts.children[0].title).toBe('Доп. соглашение');
    expect(findFile(contracts).id).not.toBe(findFile(permits).id);
    await findFile(permits).open();
    await findFile(contracts).open();
    expect(openPermit).toHaveBeenCalledWith('10', '50', '60', actor);
    expect(openContract).toHaveBeenCalledWith('10', '40', '60', actor);
    attachment.canDownload = false;
    expect((await read(contract)).canDownload).toBe(false);
    sections.permits = false;
    await expect(read(permit)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    await expect(read([company, 'contracts:10', 'contractStatus:false', 'contract:40'])).rejects.toMatchObject({
      code: 'FOLDER_NOT_FOUND',
    });
  });

  it('скрывает запрещённый статус и его файлы при обходе архива и обращении по пути', async () => {
    const { read, sections, openContract } = setup();
    sections.contractsActive = false;
    await expect(read(contract.slice(0, 2))).resolves.toMatchObject({ children: [{ children: [] }] });
    await expect(read(contract)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    expect(openContract).not.toHaveBeenCalled();
  });

  it('архивирует ДТ внутри ТС, отдельно от компании, и повторно проверяет доступ', async () => {
    const { read, sections } = setup();
    expect((await read(run)).children.map(({ title }) => title)).toEqual(['ТС №7']);
    expect((await read([...run, 'run:7'])).children.map(({ title }) => title)).toEqual(['ДТ №1']);
    expect((await read([company])).children.map(({ title }) => title)).not.toContain('ВЭД');
    await expect(read([...run, 'shipment:8'])).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    sections.ved = false;
    await expect(read(run)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
  });

  it('включает только связанные заказы карго и сохраняет запрет родителя при выборе самого заказа', async () => {
    const { read, orders, list, original } = setup();
    const path = [...cargo, 'order:30'];
    const current = await read(path);
    expect(current).toMatchObject({ title: 'КГ-30', canDownload: true });
    expect(orders).toHaveBeenCalledWith('8', actor);
    list.mockImplementation(async (input) => {
      const listing = await original(input);
      if (input.folderId === '2') listing.permissions = { ...listing.permissions, canDownload: false };
      return listing;
    });
    expect(findFile(await read(path)).canDownload).toBe(false);
    await expect(findFile(current).open()).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    list.mockImplementation(original);
    orders.mockResolvedValue([]);
    await expect(findFile(current).open()).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(read(path)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
  });

  it('скрывает закрытые папки и отмечает сбой хранилища, сохраняя остальные файлы', async () => {
    const { read, list, original } = setup();
    list.mockImplementation(async (input) => {
      if (input.cargoOrderId) throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа');
      return original(input);
    });
    expect((await read(cargo)).children).toEqual([]);
    list.mockImplementation(async (input) => ({ ...(await original(input)), storageIssue: 'offline' }));
    await expect(read([company])).resolves.toMatchObject({ unavailable: true, canDownload: true });
    list.mockImplementation(async (input) =>
      input.folderId === '3'
        ? {
            ...(await original(input)),
            archive: { mode: 'company' as const, companyId: '10', companyArea: 'company' as const },
            unavailableFiles: [{ id: '100', title: 'Пропал.txt', reason: 'missingFile' }],
          }
        : original(input),
    );
    const root = await read([company]);
    expect(root.canDownload).toBe(true);
    const lost = await read([company, 'folder:3']);
    expect(lost.children[0]).toMatchObject({ unavailable: true, canDownload: false, title: 'Пропал.txt' });
    await expect(findFile(lost).open()).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
  });

  it('разрешает отдельные блоки по ID и сверяет связь рейса с поставкой', async () => {
    const { read } = setup();
    const direct = await read(['run:7', 'shipment:8', 'folder:2', 'order:30']);
    expect(findFile(direct).title).toBe('Акт.txt');
    await expect(read(['run:7', 'shipment:55'])).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    await expect(read(['shipment:8', 'folder:2', 'order:30'])).resolves.toMatchObject({ canDownload: true });
    await expect(read(['agreements:10:40'])).resolves.toMatchObject({ title: 'Доп. соглашение' });
    await expect(read(['notValid:5'])).rejects.toMatchObject({ code: 'INVALID_DOCUMENT_SCOPE' });
  });

  it('отклоняет чужие узлы, имена вместо ключей, слишком глубокие ветки и читает больше 10 000 файлов', async () => {
    const { read, list, original } = setup();
    await expect(read(['company:../10'])).rejects.toMatchObject({ code: 'INVALID_DOCUMENT_SCOPE' });
    await expect(read(['company:99'])).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    await expect(read([company, ...Array(maxArchiveDepth).fill('folder:1')])).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SCOPE',
    });
    await expect(read([company, 'Мои документы'])).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
    list.mockImplementation(async (input) => ({
      ...(await original(input)),
      files: Array.from({ length: 10001 }, (_, i) => file(String(i))),
    }));
    expect((await read([company, 'folder:3'])).children).toHaveLength(10001);
  });
});
