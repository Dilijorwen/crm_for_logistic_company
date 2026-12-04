/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Database } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fillCargoPageModelParents } from '../cargoPageModelParents';

const run = process.env.CARGO_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(run)('родители моделей страниц карго в PostgreSQL', () => {
  let db: Database;

  beforeAll(() => {
    const database = process.env.DB_DATABASE ?? '';
    if (!database.startsWith('cargo_test_') || !process.env.DB_TEST_PREFIX?.startsWith('cargo_test')) {
      throw new Error('Для проверки нужна отдельная база cargo_test_.');
    }
    db = new Database({
      dialect: 'postgres',
      database,
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? 5432),
      username: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      logging: false,
    });
  });

  afterAll(async () => db?.close());

  it('восстанавливает прямого родителя страницы и блока, сохраняя настройки и другие страницы', async () => {
    await db.sequelize.transaction(async (transaction) => {
      await db.sequelize.query(
        `CREATE TEMP TABLE "flowModels" (uid text PRIMARY KEY, options json NOT NULL) ON COMMIT DROP;
         CREATE TEMP TABLE "flowModelTreePath" (ancestor text, descendant text, depth integer) ON COMMIT DROP;
         INSERT INTO "flowModels" VALUES
           ('page', '{"use":"RootPageModel","props":{"title":"Моё карго"}}'),
           ('grid', '{"use":"BlockGridModel"}'),
           ('block', '{"use":"CargoOrdersBlockModel","stepParams":{"pageSize":50}}'),
           ('custom', '{"use":"TableBlockModel","parentId":"administrator-grid"}'),
           ('clientsPage', '{"use":"RootPageModel"}'),
           ('unrelated', '{"use":"RootPageModel"}');
         INSERT INTO "flowModelTreePath" VALUES
           ('lccargoorders','page',1), ('page','page',0),
           ('lccargoorderstab','grid',1), ('lccargoorderstab','block',2), ('grid','block',1), ('block','block',0),
           ('lccargoorderstab','custom',2), ('grid','custom',1),
           ('lcrussianclients','clientsPage',1), ('another-route','unrelated',1);`,
        { transaction },
      );
      const readModels = async () => {
        const rows = await db.sequelize.query<{ uid: string; options: Record<string, unknown> }>(
          'SELECT uid, options FROM "flowModels"',
          { type: QueryTypes.SELECT, transaction },
        );
        return Object.fromEntries(rows.map(({ uid, options }) => [uid, options]));
      };

      const before = await readModels();
      await fillCargoPageModelParents(db, transaction);
      const repaired = await readModels();
      expect(repaired).toEqual({
        ...before,
        page: { ...before.page, parentId: 'lccargoorders' },
        grid: { ...before.grid, parentId: 'lccargoorderstab' },
        block: { ...before.block, parentId: 'grid' },
        clientsPage: { ...before.clientsPage, parentId: 'lcrussianclients' },
      });

      await fillCargoPageModelParents(db, transaction);
      expect(await readModels()).toEqual(repaired);
    });
  });
});
