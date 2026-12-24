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
import OrderTitle from '../20261224030000-cargo-order-title';

it('обновляет стандартную колонку номера заказа, сохраняя пользовательский заголовок и ширину', async () => {
  const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
  try {
    registerFlowModels(db);
    await db.sync();
    const models = db.getRepository<FlowModelRepository>('flowModels');
    const migration = new OrderTitle({ db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() });
    const uid = 'lccargoordersblockcolid';
    const column = (title: string, width: number) => ({
      uid,
      use: 'TableColumnModel',
      stepParams: {
        fieldSettings: { init: { collectionName: 'cargo_orders', fieldPath: 'id' } },
        tableColumnSettings: { title: { title }, width: { width } },
      },
    });
    await migration.up();
    expect(await models.findModelById(uid)).toBeFalsy();
    for (const [title, width, expected, size] of [
      ['Заказ', 76, 'Номер заказа', 148],
      ['Заказ', 197, 'Номер заказа', 197],
      ['Мой номер', 76, 'Мой номер', 76],
    ] as const) {
      await models.upsertModel(column(title, width));
      await migration.up();
      await migration.up();
      expect(await models.findModelById(uid)).toMatchObject(column(expected, size));
    }
  } finally {
    await db.close();
  }
});
