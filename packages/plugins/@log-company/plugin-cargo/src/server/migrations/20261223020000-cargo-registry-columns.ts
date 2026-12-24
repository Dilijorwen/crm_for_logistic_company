/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';
import type { Transaction } from '@nocobase/database';
import { get, isMatch, merge } from 'lodash';
import { createHash } from 'node:crypto';
import { cargoOrdersTable, cargoRegistry } from '../infrastructure/metadata/cargoOrdersTable';
import type { ClientDirectoryModel } from '../infrastructure/metadata/russianClientsTable';

interface Models {
  findModelById(uid: string, options: { transaction: Transaction }): Promise<ClientDirectoryModel | null>;
  upsertModel(model: object, options: { transaction: Transaction }): Promise<unknown>;
}

const oldWidths: Record<string, number> = {
  id: 88,
  createdAt: 124,
  client: 148,
  goods: 176,
  status: 172,
  payments: 138,
  shipment: 268,
};
const { uid } = cargoOrdersTable;
const prefix = uid + 'col';
// Before the registry update, goods was an optional collection column.
const goodsField =
  'lc_field_' +
  createHash('sha256')
    .update(JSON.stringify(['main', 'cargo_orders', 'goods']))
    .digest('hex');

interface Layout {
  version: number;
  columnOrder: string[];
  hiddenColumnUids: string[];
  columnWidths?: Record<string, number>;
}

function upgrade(layout: Layout, columns: Set<string>) {
  if (layout?.version !== 1 || !Array.isArray(layout.columnOrder) || !Array.isArray(layout.hiddenColumnUids)) return;
  const shipment = prefix + 'shipment';
  const order = layout.columnOrder.filter((key) => key !== shipment);
  const hidden = new Set(layout.hiddenColumnUids);
  const widths = { ...layout.columnWidths };
  for (const [field, anchor] of [
    ['createdAt', 'id'],
    ['goods', 'client'],
  ]) {
    const key = prefix + field;
    if (!columns.has(key)) continue;
    if (field === 'goods' && order.includes(goodsField)) {
      if (!hidden.has(goodsField) && !order.includes(key)) order.splice(order.indexOf(goodsField), 1, key);
      else order.splice(order.indexOf(goodsField), 1);
      hidden.delete(goodsField);
      if (widths[goodsField] !== undefined) widths[key] ??= widths[goodsField];
      delete widths[goodsField];
    }
    if (!order.includes(key)) order.splice(order.indexOf(prefix + anchor) + 1, 0, key);
  }
  if (layout.columnOrder.includes(shipment) || columns.has(shipment)) order.push(shipment);
  return {
    ...layout,
    columnOrder: order,
    hiddenColumnUids: [...hidden],
    ...(layout.columnWidths && { columnWidths: widths }),
  };
}

export default class extends Migration {
  on = 'afterSync';
  async up() {
    const models = this.db.getRepository('flowModels') as unknown as Models;
    await this.db.sequelize.transaction(async (transaction) => {
      const options = { transaction };
      const registry = await models.findModelById(cargoRegistry.uid, options);
      const table = registry?.subModels?.table;
      if (
        !table ||
        Array.isArray(table) ||
        table.uid !== uid ||
        !isMatch(table, {
          use: 'TableBlockModel',
          stepParams: { resourceSettings: cargoOrdersTable.stepParams.resourceSettings },
        })
      )
        return;
      const columns = table.subModels?.columns;
      if (!Array.isArray(columns)) return;
      const installed = new Set<string>();
      for (const column of cargoOrdersTable.subModels.columns) {
        const previous = columns.find((item) => item.uid === column.uid);
        if (
          !previous ||
          !isMatch(previous, { use: column.use, stepParams: { fieldSettings: column.stepParams.fieldSettings } })
        )
          continue;
        installed.add(previous.uid);
        if (
          get(previous, 'stepParams.tableColumnSettings.width.width') !==
          oldWidths[column.stepParams.fieldSettings.init.fieldPath]
        )
          continue;
        const width = column.stepParams.tableColumnSettings.width;
        await models.upsertModel(
          { uid: column.uid, stepParams: merge({}, previous.stepParams, { tableColumnSettings: { width } }) },
          options,
        );
      }
      const showRowNumbers = cargoOrdersTable.stepParams.tableSettings.showRowNumbers;
      await models.upsertModel(
        { uid, stepParams: merge({ tableSettings: { showRowNumbers } }, table.stepParams) },
        options,
      );
      const actions = table.subModels?.actions;
      const search =
        Array.isArray(actions) &&
        actions.find((action) => action.uid === uid + 'search' && action.use === 'CollectionSearchActionModel');
      if (
        search &&
        search.props?.searchPlaceholder === 'Поиск заказов' &&
        !get(search, 'stepParams.collectionSearchSettings.appearance.searchPlaceholder')
      ) {
        const appearance = { searchPlaceholder: search.props.searchPlaceholder };
        await models.upsertModel(
          { uid: search.uid, stepParams: merge({}, search.stepParams, { collectionSearchSettings: { appearance } }) },
          options,
        );
      }
      const preferences = this.db.getCollection('lc_table_personalizations');
      if (!preferences) return;
      const rows = await preferences.model.findAll({
        where: { tableUid: uid },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      for (const row of rows) {
        const settings = upgrade(row.get('settings') as Layout, installed);
        if (settings) await row.update({ settings }, options);
      }
    });
  }
}
