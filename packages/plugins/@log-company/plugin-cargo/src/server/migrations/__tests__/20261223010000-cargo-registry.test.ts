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
import { createCargoOrdersTable } from '../../infrastructure/metadata/cargoOrdersTable';
import Registry from '../20261223010000-cargo-registry';
import Columns from '../20261223020000-cargo-registry-columns';
import Quantity from '../20261224010000-cargo-order-quantity';

it('обновляет существующий реестр, сохраняет форму заказа и пользовательские настройки при повторе', async () => {
  const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
  try {
    registerFlowModels(db);
    db.collection({
      name: 'lc_table_personalizations',
      fields: [
        { type: 'string', name: 'tableUid' },
        { type: 'json', name: 'settings' },
      ],
    });
    await db.sync();
    const models = db.getRepository<FlowModelRepository>('flowModels');
    const migration = new Registry({ db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() });
    const uid = 'lccargoordersblock';
    const table = createCargoOrdersTable(uid);
    const [id, , client, goods, quantity, status, payments, shipment] = table.subModels.columns;
    status.stepParams.tableColumnSettings.width.width = 172;
    const prefs = db.getRepository('lc_table_personalizations');
    const settings = {
      version: 1,
      columnOrder: [id.uid, client.uid, status.uid, shipment.uid, payments.uid, 'custom'],
      hiddenColumnUids: [payments.uid],
      columnWidths: { [shipment.uid]: 300 },
    };
    await prefs.create({
      values: [
        { tableUid: uid, settings },
        { tableUid: 'unrelated', settings },
      ],
    });
    client.stepParams.tableColumnSettings.width.width = 234;
    shipment.stepParams.tableColumnSettings.title.title = 'Поставка';
    table.subModels.columns = [id, client, status, shipment, payments];
    await models.upsertModel({
      uid: 'lccargoordersgrid',
      use: 'BlockGridModel',
      async: true,
      subModels: { items: [table] },
    });
    await migration.up();
    await migration.up();
    const columns = new Columns({ db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() });
    await columns.up();
    await columns.up();
    const addQuantity = new Quantity({ db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() });
    await addQuantity.up();
    await addQuantity.up();
    expect((await prefs.findOne({ filter: { tableUid: uid } })).get('settings')).toEqual({
      ...settings,
      columnOrder: [
        id.uid,
        uid + 'colcreatedAt',
        client.uid,
        uid + 'colgoods',
        quantity.uid,
        status.uid,
        payments.uid,
        'custom',
        shipment.uid,
      ],
    });
    expect((await prefs.findOne({ filter: { tableUid: 'unrelated' } })).get('settings')).toEqual(settings);
    const grid = await models.findModelById('lccargoordersgrid', { includeAsyncNode: true });
    const registry = grid.subModels.items[0];
    expect(registry.use).toBe('CargoRegistryBlockModel');
    const native = registry.subModels.table;
    expect(native.uid).toBe(uid);
    expect(native.subModels.columns.map((col: { uid: string }) => col.uid.slice(uid.length + 3))).toEqual([
      'id',
      'createdAt',
      'client',
      'goods',
      'quantity',
      'status',
      'payments',
      'shipment',
    ]);
    expect(native.subModels.columns[2].stepParams.tableColumnSettings.width.width).toBe(234);
    expect(native.subModels.columns[4].stepParams.fieldSettings.init.fieldPath).toBe('goods');
    expect(native.subModels.columns[4].stepParams.tableColumnSettings.title.title).toBe('Количество, шт.');
    expect(native.subModels.columns[5].stepParams.tableColumnSettings.width.width).toBe(140);
    expect(native.subModels.columns[7].stepParams.tableColumnSettings.title.title).toBe('Перевозка');
    expect(native.subModels.columns[0].subModels.field.subModels.page.use).toBe('ChildPageModel');
    // Simulate an existing registry where the owner has hidden goods.
    await models.remove(quantity.uid);
    const saved = { ...settings, columnOrder: [client.uid, goods.uid, shipment.uid], hiddenColumnUids: [goods.uid] };
    const owner = await prefs.create({ values: { tableUid: uid, settings: saved } });
    await addQuantity.up();
    await owner.reload();
    expect(owner.get('settings')).toEqual({
      ...saved,
      columnOrder: [client.uid, goods.uid, quantity.uid, shipment.uid],
      hiddenColumnUids: [goods.uid, quantity.uid],
    });
    const upgraded = await models.findModelById(uid);
    expect(upgraded.subModels.columns[4].uid).toBe(quantity.uid);
  } finally {
    await db.close();
  }
});
