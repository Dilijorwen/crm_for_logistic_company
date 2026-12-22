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
import ClientDirectoryColumns from '../20261222010000-client-directory-columns';

it.each([
  ['667a4b32bc1', 'd68c569c3b8', 'chinese_clients', 'shipments'],
  ['lccargoclientstable', 'lccargoclientscargo_orders', 'russian_clients', 'cargo_orders'],
])('убирает только штатную колонку связей из таблицы %s', async (uid, columnId, collectionName, fieldPath) => {
  const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
  try {
    registerFlowModels(db);
    await db.sync();
    const models = db.getRepository<FlowModelRepository>('flowModels');
    const migration = new ClientDirectoryColumns({
      db,
      sequelize: db.sequelize,
      queryInterface: db.sequelize.getQueryInterface(),
    });
    const relation = {
      use: 'TableColumnModel',
      stepParams: { fieldSettings: { init: { dataSourceKey: 'main', collectionName, fieldPath } } },
    };
    await models.upsertModel({
      uid,
      use: 'TableBlockModel',
      subModels: {
        columns: [
          {
            uid: 'name',
            use: 'TableColumnModel',
            subModels: {
              field: {
                uid: 'nameField',
                use: 'DisplayTextFieldModel',
                subModels: {
                  page: {
                    uid: 'details',
                    use: 'ChildPageModel',
                    subModels: {
                      items: [{ ...relation, uid: 'cardRelation', use: 'DetailsItemModel' }],
                    },
                  },
                },
              },
            },
          },
          {
            ...relation,
            uid: columnId,
            subModels: { field: { uid: 'relationField', use: 'DisplayNumberFieldModel' } },
          },
          { ...relation, uid: 'customRelation' },
        ],
      },
    });
    const card = await models.findModelById('name');
    await migration.up();
    await migration.up();
    const result = await models.findModelById(uid);
    expect(result.subModels.columns.map((item: { uid: string }) => item.uid)).toEqual(['name', 'customRelation']);
    expect(await models.findModelById('name')).toEqual(card);
    expect(await models.findModelById('relationField')).toBeNull();
  } finally {
    await db.close();
  }
});
