/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase } from '@nocobase/database';
import { describe, expect, it } from 'vitest';
import flowModels from '../../../../../../../@nocobase/plugin-flow-engine/src/server/collections/flowModels';
import flowModelTreePath from '../../../../../../../@nocobase/plugin-flow-engine/src/server/collections/flowModelTreePath';
import { FlowSchemaModel } from '../../../../../../../@nocobase/plugin-flow-engine/src/server/model';
import FlowModelRepository from '../../../../../../../@nocobase/plugin-flow-engine/src/server/repository';
import { upgradeRussianClientsTable } from '../upgradeRussianClientsTable';

describe('обновление справочника «Русские»', () => {
  it('подключает штатные действия у существующей таблицы и сохраняет изменения конструктора при повторном обновлении', async () => {
    const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
    try {
      db.registerModels({ FlowSchemaModel });
      db.registerRepositories({ FlowModelRepository });
      db.collection(flowModels);
      db.collection(flowModelTreePath);
      await db.sync();
      const models = db.getRepository<FlowModelRepository>('flowModels');
      const uid = 'lccargoclientstable';
      await models.upsertModel({
        uid,
        use: 'TableBlockModel',
        props: { pageSize: 50 },
        subModels: {
          columns: [
            {
              uid: 'custom-contact',
              use: 'TableColumnModel',
              stepParams: { fieldSettings: { init: { fieldPath: 'contact_info' } } },
            },
            {
              uid: 'lccargoclientsname',
              use: 'TableColumnModel',
              stepParams: { tableColumnSettings: { width: { width: 399 } } },
              subModels: { field: { uid: 'lccargoclientsnamevalue', use: 'DisplayTextFieldModel' } },
            },
          ],
          actions: [
            {
              uid: 'lccargoclientscreate',
              use: 'AddNewActionModel',
              props: { title: 'Добавить клиента' },
              stepParams: { popupSettings: { openView: { mode: 'page' } } },
            },
          ],
        },
      });
      const upgrade = () => db.sequelize.transaction((transaction) => upgradeRussianClientsTable(db, transaction));
      await upgrade();
      const result = await models.findModelById(uid);
      expect(result.props.pageSize).toBe(50);
      expect(result.subModels.columns.map((item: { uid: string }) => item.uid)).toEqual([
        'custom-contact',
        'lccargoclientsname',
        'lccargoclientsis_active',
        'lccargoclientscargo_orders',
      ]);
      expect(result.subModels.columns[1].stepParams.tableColumnSettings.width.width).toBe(399);
      const details =
        result.subModels.columns[1].subModels.field.subModels.page.subModels.tabs[0].subModels.grid.subModels.items[0];
      expect(details.use).toBe('DetailsBlockModel');
      expect(details.subModels.actions[0].use).toBe('EditActionModel');
      expect(result.subModels.actions.map((item: { use: string }) => item.use)).toEqual([
        'CollectionSearchActionModel',
        'AddNewActionModel',
        'FilterActionModel',
        'BulkDeleteActionModel',
      ]);
      const create = result.subModels.actions[1];
      expect(create.props.title).toBe('Добавить новый');
      expect(create.stepParams.popupSettings.openView.mode).toBe('page');
      expect(create.subModels).toBeUndefined();
      await upgrade();
      expect(await models.findModelById(uid)).toEqual(result);
    } finally {
      await db.close();
    }
  });
});
