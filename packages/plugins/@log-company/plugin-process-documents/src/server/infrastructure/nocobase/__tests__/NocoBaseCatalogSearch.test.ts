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

const actor = { userId: '10', isRoot: false, authorizationContext: {} };

describe('Поиск файлов рейса', () => {
  it('ограничивает SQL-кандидатов связями выбранных компании и рейса', async () => {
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
          { type: 'run', run: { id: '77', title: 'Рейс №17' } },
          { type: 'shipment', shipment: { id: '22', title: 'Поставка №42' } },
        ],
        folders: [],
        target: { kind: 'scoped' },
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
    title: 'ДС',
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
    listCompanies = true,
    card = false,
    companyId = '10' as string | null,
  } = {}) {
    const permit = { ...document, company_id: companyId };
    const find = vi.fn().mockResolvedValue([asModel(permit)]);
    const findOne = vi.fn().mockResolvedValue(asModel({ id: '10', name: 'Компания' }));
    const permissionFilter = vi.fn(async (resource: string, action: string) =>
      (resource === 'our_companies' && company && (action !== 'list' || listCompanies)) ||
      (resource === 'permit_documents' && card)
        ? {}
        : null,
    );
    const access = {
      permissionFilter,
      sectionPermissions: vi.fn(async () => ({ sections: { permits: section } })),
      assertAttachmentSection: vi.fn(),
    } as unknown as NocoBaseProcessDocumentAccess;
    const database = {
      hasCollection: () => true,
      getCollection: (name: string) =>
        ['attachments', 'permit_documents'].includes(name)
          ? { getField: () => ({}), model: { getTableName: () => name } }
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
    return { search: (path: string[]) => search.execute({ query: 'Декларация', path }, actor) };
  }

  it.each([[], ['company:10', 'permits:10', 'permitGroup:valid', 'permitGroup:5']].map((path) => ({ path })))(
    'находит файл в разрешённой компании без доступа к карточкам, путь $path',
    async ({ path }) => {
      const { search } = fixture();
      const { rows } = await search(path);
      expect(rows).toHaveLength(1);
      expect(rows[0].target).toEqual({ kind: 'attachment', collection: 'permit_documents', ownerId: '32' });
      expect(rows[0].nodes).toMatchObject([
        { type: 'company', company: { id: '10' } },
        { type: 'permits' },
        { type: 'permitGroup', folder: { title: 'Действителен' } },
        { type: 'permitGroup', folder: { title: '5' } },
      ]);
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

  it('ищет из доступной карточки компании без права на список компаний, сохраняя ограничения глобального поиска', async () => {
    const { search } = fixture({ listCompanies: false });
    expect((await search(['company:10'])).rows).toHaveLength(1);
    expect((await search(['company:11'])).rows).toEqual([]);
    expect((await search([])).rows).toEqual([]);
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
