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
