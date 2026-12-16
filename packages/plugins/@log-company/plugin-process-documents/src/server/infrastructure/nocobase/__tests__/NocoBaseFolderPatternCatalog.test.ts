/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { NocoBaseFolderPatternCatalog } from '../NocoBaseFolderPatternCatalog';

const rows = [
  { id: '1', parent_folder_id: null, owner_id: '10', title: 'Архив' },
  { id: '2', parent_folder_id: null, owner_id: '20', title: 'АРХИВ' },
  { id: '3', parent_folder_id: null, owner_id: '10', title: 'По запросу' },
  { id: '4', parent_folder_id: '1', owner_id: '10', title: 'Копии' },
  { id: '5', parent_folder_id: '2', owner_id: '20', title: 'копии' },
  { id: '6', parent_folder_id: '2', owner_id: '10', title: 'Копии' },
  { id: '7', parent_folder_id: '3', owner_id: '10', title: 'Копии' },
];
function fixture() {
  const query = vi.fn(
    async (_sql: string, { replacements: { parents } }: { replacements: { parents: string[] | null } }) => [
      rows.filter((row) => (parents ? parents.includes(row.parent_folder_id ?? '') : !row.parent_folder_id)),
    ],
  );
  const getRepository = vi.fn(() => ({
    find: vi.fn(async () =>
      ['10', '20'].map((id) => ({
        get: (name: string) => {
          if (name === 'id') return id;
          if (name === 'run_number') return id === '10' ? 46 : null;
          return id === '10' ? 'Нептун' : 'Альфа';
        },
      })),
    ),
  }));
  const plugin = { db: { getRepository, sequelize: { query } } } as unknown as Plugin;
  return { catalog: new NocoBaseFolderPatternCatalog(plugin), query };
}
it('показывает один образец верхнеуровневой пользовательской папки и пропускает системную', async () => {
  const { catalog } = fixture();
  expect(await catalog.companyRoots()).toEqual([{ id: '1', title: 'Архив' }]);
});
it('считает совпадения по всей цепочке в рамках владельца и возвращает примеры с именами компаний', async () => {
  const { catalog, query } = fixture();
  const scope = { mode: 'company', companyId: '10', companyArea: 'company' } as const;
  expect(await catalog.preview(scope, ['Архив', 'Копии'])).toEqual({
    matchCount: 2,
    matches: ['Нептун / Архив / Копии', 'Альфа / Архив / Копии'],
  });
  expect(query.mock.calls.every(([sql]) => sql.includes("company_area = 'company'"))).toBe(true);
});

it('в примерах прав показывает порядковый номер машины и не подставляет ID при пустом номере', async () => {
  const { catalog } = fixture();
  const result = await catalog.preview({ mode: 'run', runId: '10' }, ['Архив']);
  expect(result.matches).toEqual(['ТС №46 / Архив', 'Транспортное средство / Архив']);
});
