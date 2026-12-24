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
import { isMatch } from 'lodash';
import { cargoOrdersTable, cargoRegistry } from '../infrastructure/metadata/cargoOrdersTable';
import type { ClientDirectoryModel } from '../infrastructure/metadata/russianClientsTable';

type Options = { transaction: Transaction };
interface Models {
  findModelById(uid: string, options: Options): Promise<ClientDirectoryModel | null>;
  upsertModel(model: object, options: Options): Promise<unknown>;
  attach(
    uid: string,
    target: { parentId: string; subKey: string; subType: string; position: { type: 'after'; target: string } },
    options: Options,
  ): Promise<unknown>;
}

export default class extends Migration {
  on = 'afterSync';
  async up() {
    const { uid, subModels } = cargoOrdersTable;
    const goods = uid + 'colgoods';
    const quantity = subModels.columns.find((column) => column.uid === uid + 'colquantity');
    if (!quantity) return;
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
      const binding = { use: quantity.use, stepParams: { fieldSettings: quantity.stepParams.fieldSettings } };
      const anchor = columns.findIndex((column) => column.uid === goods && isMatch(column, binding));
      if (anchor < 0) return;
      const parent = { parentId: uid, subKey: 'columns', subType: 'array' };
      const current = columns.findIndex((column) => column.uid === quantity.uid);
      if (current < 0) {
        if (await models.findModelById(quantity.uid, options)) return;
        await models.upsertModel({ ...quantity, ...parent }, options);
      } else if (!isMatch(columns[current], binding)) return;
      if (current !== anchor + 1) {
        await models.attach(quantity.uid, { ...parent, position: { type: 'after', target: goods } }, options);
      }
      const preferences = this.db.getCollection('lc_table_personalizations');
      if (!preferences) return;
      const rows = await preferences.model.findAll({
        where: { tableUid: uid },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      for (const row of rows) {
        const settings = row.get('settings') as { version: number; columnOrder: string[]; hiddenColumnUids: string[] };
        if (
          settings?.version !== 1 ||
          !Array.isArray(settings.columnOrder) ||
          !Array.isArray(settings.hiddenColumnUids)
        )
          continue;
        const columnOrder = [...settings.columnOrder];
        const index = columnOrder.indexOf(goods);
        if (index < 0 || columnOrder.includes(quantity.uid)) continue;
        columnOrder.splice(index + 1, 0, quantity.uid);
        const hidden = new Set(settings.hiddenColumnUids);
        if (hidden.has(goods)) hidden.add(quantity.uid);
        await row.update({ settings: { ...settings, columnOrder, hiddenColumnUids: [...hidden] } }, options);
      }
    });
  }
}
