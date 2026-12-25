/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import type { DocumentScopeService } from '../../../application/DocumentScopeService';
import type { NocoBaseProcessDocumentAccess } from '../NocoBaseProcessDocumentAccess';
import { NocoBaseCatalogSearch } from '../NocoBaseCatalogSearch';
import { createCatalogSearchCursorCodec } from '../CatalogSearchCursorCodec';
import { SearchCatalogDocuments } from '../../../application/SearchCatalogDocuments';
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';

const actor = { userId: '10', isRoot: false, authorizationContext: {} };

describe('Поиск файлов машины', () => {
  it('ищет сохранённые папки по имени и продолжает со следующего источника без переноса ID', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([[{ id: '12', folder_id: '12', name: 'Акты', company_id: '10' }]])
      .mockResolvedValue([[]]);
    const database = {
      getCollection: (name: string) =>
        name.startsWith('process_') ? { model: { getTableName: () => name } } : undefined,
      sequelize: { query, getQueryInterface: () => ({ queryGenerator: { quoteTable: (name: string) => name } }) },
    } as unknown as Database;
    const search = new NocoBaseCatalogSearch(
      database,
      {} as DocumentScopeService,
      {} as NocoBaseProcessDocumentAccess,
      actor,
      { path: [], query: 'Акты', includeFolders: true },
    );
    const rows = await search.candidates('Акты', { source: 'folder', id: '17' }, 10);
    expect(rows).toMatchObject([{ source: 'folder', id: '12', folderId: '12' }]);
    expect(query.mock.calls[0][0]).toContain('from process_document_folders');
    expect(query.mock.calls[0][0]).toContain('draft_token is null');
    expect(query.mock.calls[1][0]).toContain('from process_documents');
    expect(query.mock.calls[1][1].replacements.after).toBeUndefined();
    await search.candidates('Акты', { source: 'scoped', id: '9' }, 10);
    expect(query.mock.calls[2][0]).toContain('from process_documents');
    expect(query.mock.calls[2][1].replacements.after).toBe('9');
  });

  it('ограничивает SQL-кандидатов связями выбранных компании и машины', async () => {
    const query = vi.fn().mockResolvedValue([[]]);
    const database = {
      getCollection: (name: string) => ({ model: { getTableName: () => name } }),
      sequelize: { query, getQueryInterface: () => ({ queryGenerator: { quoteTable: (name: string) => name } }) },
    } as unknown as Database;
    const reader = new NocoBaseCatalogSearch(
      database,
      {} as DocumentScopeService,
      {} as NocoBaseProcessDocumentAccess,
      actor,
      { path: ['company:10', 'customs:10', 'run:77'], query: 'Инвойс' },
    );
    await reader.candidates('Инвойс', undefined, 64);

    const [sql, options] = query.mock.calls[0];
    expect(sql).toContain('transport_run_id = :runId');
    expect(sql).toContain('select shipment_id from transport_run_shipments');
    expect(sql).toContain('select id from shipments where company_id = :companyId');
    expect(options.replacements).toMatchObject({ companyId: '10', runId: '77', limit: 64 });
  });

  it('находит связанную поставку без компании и не использует скрытый номер машины', async () => {
    const shipmentFind = vi.fn().mockResolvedValue({
      toJSON: () => ({ id: '22', shipment_number: 42, company_id: null }),
    });
    const runFind = vi.fn().mockResolvedValue({
      toJSON: () => ({ id: '77', run_number: 17 }),
    });
    const database = {
      hasCollection: (name: string) => ['shipments', 'transport_runs'].includes(name),
      getRepository: (name: string) => ({ findOne: name === 'shipments' ? shipmentFind : runFind }),
    } as unknown as Database;
    const scopes = {
      resolve: vi.fn().mockResolvedValue({ mode: 'shipment', shipmentId: '22' }),
      assertFolderAccess: vi.fn(),
      getBreadcrumbs: vi.fn().mockResolvedValue([]),
    } as unknown as DocumentScopeService;
    const access = {
      permissionFilter: (_collection: string, _action: string, _actor: unknown, field?: string) =>
        field === 'vehicle.registration_number' ? null : {},
    } as unknown as NocoBaseProcessDocumentAccess;
    const reader = new NocoBaseCatalogSearch(database, scopes, access, actor, { path: ['run:77'], query: 'Инвойс' });

    expect(await reader.locations({ source: 'scoped', id: '1', title: 'Инвойс.pdf', shipmentId: '22' })).toEqual([
      {
        nodes: [
          { type: 'run', run: { id: '77', title: 'ТС №17' } },
          { type: 'shipment', shipment: { id: '22', title: 'Поставка №42' } },
        ],
        folders: [],
        target: { kind: 'scoped' },
        canDownload: true,
      },
    ]);
    expect(shipmentFind).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: { $and: [{}, {}, { id: '22' }, { 'runs.id': '77' }] },
      }),
    );
    expect(runFind.mock.calls[0][0].appends).not.toContain('vehicle.registration_number');
  });
});

describe('Поиск вложений разрешительных документов', () => {
  const document = {
    id: '32',
    company_id: '10',
    title: 'Д-32/2026',
    status: 'valid',
    internal_number: 5,
    document_type: 'declaration_of_conformity',
  };
  const asModel = (row: Record<string, unknown>) => ({
    toJSON: () => row,
    get: (key: string | { plain: boolean }) => (typeof key === 'string' ? row[key] : row),
  });

  function fixture({
    section = true,
    company = true,
    card = false,
    companyId = '10' as string | null,
    mixed = false,
    workspaceSection = undefined as string | undefined,
    blockedArchive = false,
  } = {}) {
    const permit = { ...document, company_id: companyId, workspace_section: workspaceSection };
    const find = vi.fn().mockResolvedValue([asModel(permit)]);
    if (mixed) {
      find.mockImplementation(async ({ fields }) =>
        fields.includes('internal_number')
          ? [
              asModel(permit),
              asModel({ ...permit, id: '33', document_type: 'certificate_of_conformity', title: 'С-33' }),
            ]
          : [asModel(permit)],
      );
    }
    const findOne = vi.fn().mockResolvedValue(asModel({ id: '10', name: 'Компания' }));
    const permissionFilter = vi.fn(async (resource: string) => (resource === 'permit_documents' && card ? {} : null));
    const access = {
      permissionFilter,
      catalogDownload: vi.fn(async (key: string) => key === 'permitsRenewed'),
      sectionPermissions: vi.fn(async () => ({
        sections: { permits: company && section, company, permitsArchive: !blockedArchive },
      })),
      assertAttachmentSection: vi.fn(),
    } as unknown as NocoBaseProcessDocumentAccess;
    const database = {
      hasCollection: () => true,
      getCollection: (name: string) =>
        ['attachments', 'permit_documents'].includes(name)
          ? {
              getField: (field: string) => (field !== 'workspace_section' || workspaceSection ? {} : undefined),
              model: { getTableName: () => name },
            }
          : undefined,
      getRepository: (name: string) =>
        name === 'our_companies' ? { findOne } : { find, findOne: async () => asModel(permit) },
      sequelize: {
        query: vi.fn(async () => [[{ id: '80', name: 'Декларация.pdf' }]]),
        getQueryInterface: () => ({ queryGenerator: { quoteTable: (name: string) => name } }),
      },
    } as unknown as Database;
    const search = new SearchCatalogDocuments(
      (actor, request) => new NocoBaseCatalogSearch(database, {} as DocumentScopeService, access, actor, request),
      createCatalogSearchCursorCodec('main', 'fixture-secret'),
    );
    return { search: (path: string[]) => search.execute({ query: 'Декларация', path }, actor), permissionFilter };
  }

  it.each([[], ['company:10', 'permits:10', 'permitGroup:valid', 'permitGroup:5']].map((path) => ({ path })))(
    'находит файл в разрешённой компании без доступа к карточкам, путь $path',
    async ({ path }) => {
      const { search, permissionFilter } = fixture();
      const { rows } = await search(path);
      expect(rows).toHaveLength(1);
      expect(rows[0].canDownload).toBe(false);
      expect(rows[0].target).toEqual({ kind: 'attachment', collection: 'permit_documents', ownerId: '32' });
      expect(rows[0].nodes).toMatchObject([
        { type: 'company', company: { id: '10' } },
        { type: 'permits' },
        { type: 'permitGroup', folder: { title: 'Действителен' } },
        { type: 'permitGroup', folder: { title: '5' } },
      ]);
      for (const node of rows[0].nodes) {
        if (node.type === 'permitGroup') expect(Object.keys(node.folder).sort()).toEqual(['id', 'title']);
      }
      expect(permissionFilter).not.toHaveBeenCalled();
    },
  );

  it.each([{ section: false }, { company: false }, { companyId: null }])(
    'скрывает файл закрытой компании, раздела или документа без компании, %j',
    async (options) => expect((await fixture({ ...options, card: true }).search([])).rows).toEqual([]),
  );

  it('в отдельной карточке проверяет право на карточку и поле даже при открытом разделе', async () => {
    expect((await fixture().search(['permit:32'])).rows).toEqual([]);
    const { rows } = await fixture({ card: true, companyId: null }).search(['permit:32']);
    expect(rows[0].nodes).toMatchObject([{ type: 'permit', permit: { id: '32' } }]);
  });

  it('находит разрешённый файл в общем каталоге и только в его компании', async () => {
    const { search } = fixture();
    expect((await search(['company:10'])).rows).toHaveLength(1);
    expect((await search(['company:11'])).rows).toEqual([]);
    expect((await search([])).rows).toHaveLength(1);
  });

  it('исключает закрытый архив из общего и локального поиска, даже если статус документа действующий', async () => {
    const { search } = fixture({ workspaceSection: 'archived', blockedArchive: true, card: true });
    expect((await search([])).rows).toEqual([]);
    expect((await search(['company:10', 'permits:10', 'permitGroup:archived'])).rows).toEqual([]);
  });

  it('показывает номер документа в пути поиска и находит файл внутри этой подпапки', async () => {
    const { search } = fixture({ mixed: true });
    const { rows } = await search([
      'company:10',
      'permits:10',
      'permitGroup:valid',
      'permitGroup:5',
      'permitGroup:document-32',
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].nodes.at(-1)).toMatchObject({
      type: 'permitGroup',
      folder: { id: 'document-32', title: 'ДС — Д-32/2026' },
    });
  });

  it('показывает вкладку, статус, внутренний номер и номер документа в пути поиска', async () => {
    const { search } = fixture({ mixed: true, workspaceSection: 'resumed' });
    const path = [
      'company:10',
      'permits:10',
      'permitGroup:resumed',
      'permitGroup:valid',
      'permitGroup:5',
      'permitGroup:document-32',
    ];
    const { rows } = await search(path);

    expect(rows).toHaveLength(1);
    expect(rows[0].canDownload).toBe(true);
    expect(rows[0].nodes.slice(2).map((node) => (node.type === 'permitGroup' ? node.folder.title : node.type))).toEqual(
      ['Возобновлённые', 'Действителен', '5', 'ДС — Д-32/2026'],
    );
    expect((await search([...path.slice(0, 2), 'permitGroup:archived', ...path.slice(3)])).rows).toEqual([]);
  });
});

describe('Файловые права в общем поиске', () => {
  const file = { source: 'scoped' as const, id: '90', title: 'Документ.pdf' };
  const contractFile = { ...file, source: 'attachment' as const };
  const model = (row: Record<string, unknown>) => ({ toJSON: () => row });

  function fixture({ section = true, folder = true, contractsActive = true } = {}) {
    const importers = ['10', '20'].map((id) => ({ id }));
    const companies = vi.fn(async ({ filter }: { filter: { $and: Array<{ id?: string }> } }) =>
      model({ id: filter.$and[0].id, name: 'Компания' }),
    );
    const contracts = {
      find: vi.fn(async () => [model({ id: '30', importers })]),
      findOne: vi.fn(async () => model({ id: '30', name: 'Договор №30', is_active: true })),
    };
    const shipments = vi.fn(async () =>
      model({ id: '50', company_id: '10', shipment_number: '5', runs: [{ id: '40' }] }),
    );
    const run = vi.fn(async () =>
      model({ id: '40', shipments: importers.map(({ id }) => ({ company_id: id, createdAt: '2026-01-15' })) }),
    );
    const repositories = {
      contracts,
      our_companies: { findOne: companies },
      shipments: { findOne: shipments },
      transport_runs: { findOne: run },
    };
    const database = {
      hasCollection: (name: string) => Object.prototype.hasOwnProperty.call(repositories, name),
      getCollection: (name: string) => (name === 'contracts' ? { getField: () => ({}) } : undefined),
      getRepository: (name: keyof typeof repositories) => repositories[name],
      sequelize: {
        query: async () => [
          { processNumber: 3, createdAt: '2026-01-15', runId: '40', shipmentId: '50', cardNumber: 1, companyId: '10' },
        ],
      },
    } as unknown as Database;
    const permissionFilter = vi.fn(async () => null);
    const access = {
      permissionFilter,
      catalogDownload: vi.fn(async () => false),
      sectionPermissions: vi.fn(async (id: string) => ({
        sections: { company: true, contracts: id === '10' && section, contractsActive, ved: id === '10' && section },
      })),
    } as unknown as NocoBaseProcessDocumentAccess;
    const scopes = {
      resolve: vi.fn(async () => {
        if (!section) throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к ВЭД.');
        return {};
      }),
      assertFolderAccess: vi.fn(async (id: string | null) => {
        if (id && !folder) throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к папке.');
      }),
      getBreadcrumbs: vi.fn(async () => []),
    } as unknown as DocumentScopeService;
    return {
      reader: (path: string[] = []) =>
        new NocoBaseCatalogSearch(database, scopes, access, actor, { path, query: 'Документ' }),
      contracts,
      catalogDownload: access.catalogDownload,
      permissionFilter,
    };
  }

  it('проверяет доступ к самой найденной папке, включая запреты на вложенные пути', async () => {
    const candidate = {
      source: 'folder' as const,
      id: '61',
      title: 'Акты',
      folderId: '61',
      companyId: '10',
      companyArea: 'company' as const,
    };
    expect(await fixture({ folder: false }).reader().locations(candidate)).toEqual([]);
    expect(await fixture().reader().locations(candidate)).toMatchObject([{ target: { kind: 'folder' } }]);
  });

  it('основное вложение контракта доступно только по связи с компанией и праву на её раздел', async () => {
    const { reader, contracts, permissionFilter, catalogDownload } = fixture();
    const places = await reader().locations(contractFile);
    expect(places).toHaveLength(1);
    expect(places[0].nodes).toMatchObject([
      { type: 'company', company: { id: '10' } },
      { type: 'contracts' },
      { type: 'contractStatus', active: true },
      { type: 'contract', contract: { id: '30' } },
    ]);
    expect(places[0].target).toEqual({ kind: 'attachment', collection: 'contracts', ownerId: '30' });
    expect(catalogDownload).toHaveBeenCalledWith('contractsActive', '10', actor);
    expect(contracts.find).toHaveBeenCalledWith(
      expect.objectContaining({ filter: { $and: [{}, { 'documents.id': '90' }] } }),
    );
    expect(contracts.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ filter: { $and: [{ id: '30' }, { 'importers.id': '10' }] } }),
    );
    expect(permissionFilter).not.toHaveBeenCalled();
    expect(await fixture({ section: false }).reader().locations(contractFile)).toEqual([]);
  });

  it('исключает основные файлы и допсоглашения из поиска при запрете на статус', async () => {
    const { reader, catalogDownload } = fixture({ contractsActive: false });
    const search = reader();
    expect(await search.locations(contractFile)).toEqual([]);
    expect(await search.locations({ ...file, companyId: '10', companyArea: 'contract:30' })).toEqual([]);
    expect(catalogDownload).not.toHaveBeenCalled();
  });

  it('показывает файлы машины и поставки в одном процессе ВЭД и скрывает закрытые подпапки', async () => {
    for (const owner of [{ runId: '40' }, { shipmentId: '50' }]) {
      const { reader, permissionFilter } = fixture();
      const locations = await reader().locations({ ...file, ...owner, folderId: '61' });
      expect(locations).toHaveLength(1);
      expect(locations[0].nodes).toMatchObject([
        { type: 'ved' },
        { type: 'processGroup', folder: { title: '2026' } },
        { type: 'processGroup', folder: { title: 'Январь' } },
        { type: 'processGroup', folder: { title: 'Процесс №3' } },
        { type: 'run' },
        ...('shipmentId' in owner ? [{ type: 'shipment', shipment: { title: 'ДТ №1' } }] : []),
      ]);
      const groupFields = locations[0].nodes.flatMap((node) =>
        node.type === 'processGroup' ? [Object.keys(node.folder).sort()] : [],
      );
      expect(groupFields).toEqual([
        ['id', 'title'],
        ['id', 'title'],
        ['id', 'title'],
      ]);
      expect(permissionFilter).not.toHaveBeenCalled();
      expect(
        await fixture({ section: false })
          .reader()
          .locations({ ...file, ...owner }),
      ).toEqual([]);
      expect(
        await fixture({ folder: false })
          .reader()
          .locations({ ...file, ...owner, folderId: '61' }),
      ).toEqual([]);
    }
  });
});

it('не раскрывает позицию поиска и привязывает продолжение к запросу и приложению', () => {
  const codec = createCatalogSearchCursorCodec('main', 'test-secret');
  const position = 'scoped:12345';
  const scope = 'user:1|query:doc';
  const cursor = codec.encode(position, scope);
  expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(cursor).not.toContain(position);
  expect(codec.decode(cursor, scope)).toBe(position);
  expect(codec.decode(cursor, 'user:2|query:doc')).toBeUndefined();
  expect(createCatalogSearchCursorCodec('other', 'test-secret').decode(cursor, scope)).toBeUndefined();
});
