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
import { clientDirectories, directoryProcessColumn } from '../../infrastructure/metadata/directoryProcessColumn';
import ClientProcessTables from '../20261222030000-client-process-tables';

it.each(clientDirectories)(
  'переносит связи $collectionName в карточку после контактов ровно один раз',
  async (directory) => {
    const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
    try {
      registerFlowModels(db);
      await db.sync();
      const models = db.getRepository<FlowModelRepository>('flowModels');
      const migration = new ClientProcessTables({
        db,
        sequelize: db.sequelize,
        queryInterface: db.sequelize.getQueryInterface(),
      });
      const { table, grid, collectionName, column, fieldPath, detail } = directory;
      const resource = { dataSourceKey: 'main', collectionName };
      const custom = { uid: 'custom', use: 'TableColumnModel', props: { title: 'Настроено в конструкторе' } };
      await models.upsertModel({
        uid: table,
        use: 'TableBlockModel',
        stepParams: { resourceSettings: { init: resource } },
        subModels: { columns: [custom, directoryProcessColumn(directory)] },
      });
      await migration.up();
      expect(await models.findModelById(column)).toBeTruthy();
      await models.upsertModel({
        uid: grid,
        use: 'DetailsGridModel',
        subModels: { items: [{ uid: 'contact', use: 'DetailsItemModel' }] },
      });
      await migration.up();
      await migration.up();
      const saved = await models.findModelById(table);
      expect(saved.subModels.columns).toEqual([expect.objectContaining(custom)]);
      expect(await models.findModelById(column + 'links')).toBeNull();
      const card = await models.findModelById(grid);
      expect(card.subModels.items).toMatchObject([
        { uid: 'contact' },
        {
          uid: detail,
          use: 'DetailsItemModel',
          stepParams: {
            fieldSettings: { init: { ...resource, fieldPath } },
            detailItemSettings: { showLabel: { showLabel: false } },
          },
          subModels: {
            field: { use: 'ClientProcessLinksFieldModel', props: { orders: fieldPath === 'cargo_orders' } },
          },
        },
      ]);
    } finally {
      await db.close();
    }
  },
);
