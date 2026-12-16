/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { SearchCatalogDocuments, type CatalogSearchReader } from '../SearchCatalogDocuments';

const company = { id: '10', title: 'Компания' };
const path = [{ type: 'company', company }] as const;
const actor = { userId: '5', isRoot: false, authorizationContext: {} };

function setup() {
  const reader: CatalogSearchReader = {
    candidates: vi.fn(async (_query, cursor) =>
      cursor
        ? []
        : ['4', '3', '2', '1'].map((id) => ({
            source: 'scoped' as const,
            id,
            title: 'Инвойс.pdf',
          })),
    ),
    locations: vi.fn(async ({ id }) =>
      id === '4'
        ? []
        : [
            {
              nodes: [...path],
              folders: [{ id: id === '3' ? '123' : '456', title: 'Декларантам' }],
              target: { kind: 'scoped' as const },
            },
          ],
    ),
  };
  return {
    reader,
    search: new SearchCatalogDocuments(() => reader, { encode: (position) => position, decode: () => undefined }),
  };
}

describe('Поиск файлов', () => {
  it('показывает только разрешённые результаты под выбранной папкой', async () => {
    const { search } = setup();
    const response = await search.execute({ query: 'Инвойс', path: ['company:10'], folderId: '456' }, actor);
    expect(response.rows.map((row) => row.id)).toEqual(['2', '1']);
    expect(response.next).toBeUndefined();
  });

  it('учитывает слова в пути и не теряет вторую компанию у общего файла', async () => {
    const { reader, search } = setup();
    const location = { nodes: [...path], folders: [], target: { kind: 'scoped' as const } };
    const other = { ...location, nodes: [{ type: 'company' as const, company: { id: '20', title: 'Восток' } }] };
    vi.mocked(reader.locations).mockResolvedValue([location, location, other]);
    const request = { path: [], includeFolders: true, query: 'инвойс' };
    expect((await search.execute(request, actor)).rows[0].otherCompanies).toEqual([other]);
    const result = await search.execute({ ...request, query: 'восток / инвойс' }, actor);
    expect(result.rows[0].nodes).toEqual(other.nodes);
    expect(result.rows[0].otherCompanies).toBeUndefined();
  });

  it('отклоняет слишком короткий запрос до обращения к базе', async () => {
    const { reader, search } = setup();
    await expect(search.execute({ query: ' а ', path: [] }, actor)).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SEARCH',
    });
    expect(reader.candidates).not.toHaveBeenCalled();
  });

  it('продолжает поиск после ограниченной выборки без видимых файлов', async () => {
    const { reader, search } = setup();
    const files = Array.from({ length: 260 }, (_, index) => ({
      id: String(260 - index),
      source: 'scoped' as const,
      title: 'Инвойс.pdf',
    }));
    vi.mocked(reader.candidates).mockImplementation(async (_query, cursor, limit) =>
      files.filter(({ id }) => !cursor || Number(id) < Number(cursor.id)).slice(0, limit),
    );
    vi.mocked(reader.locations).mockImplementation(async ({ id }) =>
      Number(id) <= 4 ? [{ nodes: [...path], folders: [], target: { kind: 'scoped' } }] : [],
    );
    const first = await search.execute({ query: 'Инвойс', path: [] }, actor);
    expect(first.rows).toEqual([]);
    expect(first.next).toBeDefined();
    expect(reader.locations).toHaveBeenCalledTimes(256);
    const second = await search.execute({ query: 'Инвойс', path: [], cursor: first.next }, actor);
    expect(second.rows.map(({ id }) => id)).toEqual(['4', '3', '2', '1']);
  });

  it('возвращает продолжение только при наличии следующего видимого файла', async () => {
    const { search, reader } = setup();
    const all = Array.from({ length: 60 }, (_, index) => ({
      id: String(60 - index),
      source: 'scoped' as const,
      title: 'Инвойс.pdf',
    }));
    vi.mocked(reader.candidates).mockImplementation(async (_query, cursor, limit) =>
      all.filter((row) => !cursor || Number(row.id) < Number(cursor.id)).slice(0, limit),
    );
    const first = await search.execute({ query: 'Инвойс', path: [] }, actor);
    const second = await search.execute({ query: 'Инвойс', path: [], cursor: first.next }, actor);
    expect(first.rows).toHaveLength(50);
    expect(second.rows).toHaveLength(9);
    expect(new Set([...first.rows, ...second.rows].map(({ id }) => id)).size).toBe(59);
    expect(second.next).toBeUndefined();
  });
});
