/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase } from '@nocobase/database';
import { expect, it } from 'vitest';
import { registerFlowModels, type FlowModelRepository } from '../../../../../__tests__/flowModels';
import DirectoryProcessLinks from '../20261222020000-directory-process-links';
import RemoveOldColumns from '../20261222010000-client-directory-columns';

it.each([
  ['667a4b32bc1', 'd68c569c3b8', 'chinese_clients', 'shipments', '92da139bc6f', '5a0a8ea55f1'],
  [
    'lccargoclientstable',
    'lccargoclientscargo_orders',
    'russian_clients',
    'cargo_orders',
    'lccargoclientsdetailsgrid',
    'lccargoclientsdetailscargo_orders',
  ],
])(
  'обновляет связи %s без дубликатов и убирает список из карточки',
  async (uid, columnId, collectionName, fieldPath, grid, detail) => {
    const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
    try {
      registerFlowModels(db);
      await db.sync();
      const models = db.getRepository<FlowModelRepository>('flowModels');
      const context = { db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() };
      const resource = { dataSourceKey: 'main', collectionName };
      const stepParams = { fieldSettings: { init: { ...resource, fieldPath } } };
      await models.upsertModel({
        uid,
        use: 'TableBlockModel',
        stepParams: { resourceSettings: { init: resource } },
        subModels: {
          columns: [
            { uid: 'name', use: 'TableColumnModel' },
            { uid: columnId, use: 'TableColumnModel', stepParams },
          ],
        },
      });
      await models.upsertModel({
        uid: grid,
        use: 'DetailsGridModel',
        subModels: {
          items: [
            { uid: 'contact', use: 'DetailsItemModel' },
            {
              uid: detail,
              use: 'DetailsItemModel',
              stepParams,
              subModels: { field: { uid: 'oldValue', use: 'DisplayNumberFieldModel' } },
            },
          ],
        },
      });
      await new RemoveOldColumns(context).up();
      const migration = new DirectoryProcessLinks(context);
      await migration.up();
      await migration.up();
      const table = await models.findModelById(uid);
      expect(table.subModels.columns.map((item: { uid: string }) => item.uid)).toEqual(['name', columnId]);
      expect(table.subModels.columns[1]).toMatchObject({
        stepParams,
        subModels: { field: { use: 'ClientProcessLinksFieldModel', props: { orders: fieldPath === 'cargo_orders' } } },
      });
      expect((await models.findModelById(grid)).subModels.items).toEqual([expect.objectContaining({ uid: 'contact' })]);
      expect(await models.findModelById('oldValue')).toBeNull();
    } finally {
      await db.close();
    }
  },
);
