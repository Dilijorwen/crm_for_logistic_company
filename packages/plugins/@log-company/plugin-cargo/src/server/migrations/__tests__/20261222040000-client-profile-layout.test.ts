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
import { clientProfiles } from '../../infrastructure/metadata/clientProfile';
import { directoryProcessItem } from '../../infrastructure/metadata/directoryProcessColumn';
import ProfileLayout from '../20261222040000-client-profile-layout';

it.each(clientProfiles)(
  'одинаково группирует поля $collectionName и не добавляет связи в данные редактирования',
  async (profile) => {
    const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
    try {
      registerFlowModels(db);
      await db.sync();
      const models = db.getRepository<FlowModelRepository>('flowModels');
      const migration = new ProfileLayout({
        db,
        sequelize: db.sequelize,
        queryInterface: db.sequelize.getQueryInterface(),
      });
      const init = { dataSourceKey: 'main', collectionName: profile.collectionName };
      const fields = ['name', 'contact_info', 'comment', 'is_active'];
      for (const edit of [false, true]) {
        const uid = edit ? profile.editPopup : profile.namePopup;
        await models.upsertModel({
          uid,
          use: edit ? 'EditActionModel' : 'DisplayTextFieldModel',
          stepParams: {
            popupSettings: {
              openView: { ...init, uid, mode: 'dialog', size: edit ? 'small' : 'medium', filterByTk: 'current' },
            },
          },
        });
        const items = fields.map((fieldPath) => ({
          uid: uid + fieldPath,
          use: edit ? 'FormItemModel' : 'DetailsItemModel',
          stepParams: { fieldSettings: { init: { ...init, fieldPath } } },
          subModels: {
            field: {
              uid: uid + fieldPath + 'value',
              use: edit
                ? 'InputFieldModel'
                : fieldPath === 'is_active'
                  ? 'DisplayCheckboxFieldModel'
                  : 'DisplayTextFieldModel',
            },
          },
        }));
        await models.upsertModel({
          uid: edit ? profile.editForm : profile.details,
          use: edit ? 'EditFormModel' : 'DetailsBlockModel',
          stepParams: { resourceSettings: { init } },
          subModels: {
            grid: {
              uid: edit ? profile.editGrid : profile.grid,
              use: edit ? 'FormGridModel' : 'DetailsGridModel',
              subModels: { items: edit ? items : [...items, directoryProcessItem(profile)] },
            },
          },
        });
      }
      await migration.up();
      await migration.up();
      for (const edit of [false, true]) {
        const uid = edit ? profile.editPopup : profile.namePopup;
        const popup = await models.findModelById(uid);
        expect(popup.stepParams.popupSettings.openView).toMatchObject({ size: 'large', filterByTk: 'current' });
        const grid = await models.findModelById(edit ? profile.editGrid : profile.grid);
        const { items } = grid.subModels;
        expect(items).toHaveLength(5);
        const rows = grid.stepParams.gridSettings.grid.layout.rows;
        expect(rows.map((row: { cells: { items: string[] }[] }) => row.cells.flatMap((cell) => cell.items))).toEqual([
          [uid + 'name', uid + 'is_active'],
          [uid + 'contact_info', uid + 'comment'],
          [items[4].uid],
        ]);
        if (edit) {
          expect(
            items
              .slice(0, 4)
              .map(
                (item: { stepParams: { fieldSettings: { init: { fieldPath: string } } } }) =>
                  item.stepParams.fieldSettings.init.fieldPath,
              ),
          ).toEqual(fields);
          expect(items[4]).toMatchObject({
            use: 'ClientProcessPreviewModel',
            props: { orders: profile.collectionName === 'russian_clients' },
          });
          expect(items[4].stepParams?.fieldSettings).toBeUndefined();
        } else {
          expect(items[0].subModels.field.use).toBe('ClientProfileValueModel');
          expect(items[4].subModels.field.use).toBe('ClientProcessLinksFieldModel');
        }
      }
    } finally {
      await db.close();
    }
  },
);
