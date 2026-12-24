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
import { cargoOrdersTable, cargoRegistry } from '../infrastructure/metadata/cargoOrdersTable';
import type { ClientDirectoryModel } from '../infrastructure/metadata/russianClientsTable';

type Options = { transaction: Transaction };
interface Models {
  findModelById(uid: string, options: Options): Promise<ClientDirectoryModel | null>;
  upsertModel(model: object, options: Options): Promise<unknown>;
  attach(
    uid: string,
    target: {
      parentId: string;
      subKey: string;
      subType: string;
      position: 'last' | { type: 'before' | 'after'; target: string };
    },
    options: Options,
  ): Promise<unknown>;
}

const previousTitles: Record<string, string> = { status: 'Этап', shipment: 'Поставка', payments: 'Поступило' };

export default class extends Migration {
  on = 'afterSync';
  async up() {
    const models = this.db.getRepository('flowModels') as unknown as Models;
    await this.db.sequelize.transaction(async (transaction) => {
      const options = { transaction };
      const { uid } = cargoOrdersTable;
      const grid = await models.findModelById('lccargoordersgrid', options);
      const items = grid?.subModels?.items;
      if (!grid || !Array.isArray(items)) return;
      const table = items.find((item) => item.uid === uid);
      if (
        !table ||
        !isMatch(table, {
          use: 'TableBlockModel',
          stepParams: { resourceSettings: cargoOrdersTable.stepParams.resourceSettings },
        })
      )
        return;
      if (await models.findModelById(cargoRegistry.uid, options)) return;
      const columns = table.subModels?.columns;
      if (!Array.isArray(columns)) return;

      // Preserve the original table UID, its nested actions, personalized views and designer fields.
      const wrapper = { uid: cargoRegistry.uid, use: cargoRegistry.use };
      await models.upsertModel(wrapper, options);
      await models.attach(
        wrapper.uid,
        { parentId: grid.uid, subKey: 'items', subType: 'array', position: { type: 'before', target: uid } },
        options,
      );
      await models.attach(
        uid,
        { parentId: wrapper.uid, subKey: 'table', subType: 'object', position: 'last' },
        options,
      );
      const parent = { parentId: uid, subKey: 'columns', subType: 'array' };
      for (const column of cargoOrdersTable.subModels.columns) {
        const { fieldPath } = column.stepParams.fieldSettings.init;
        const existing = columns.find((item) => item.uid === column.uid);
        if (!existing) {
          if (fieldPath !== 'createdAt' && fieldPath !== 'goods') continue;
          if (columns.some((item) => get(item, 'stepParams.fieldSettings.init.fieldPath') === fieldPath)) continue;
          if (await models.findModelById(column.uid, options)) continue;
          const target = uid + 'col' + (fieldPath === 'goods' ? 'client' : 'id');
          await models.upsertModel({ ...column, ...parent }, options);
          if (columns.some((item) => item.uid === target))
            await models.attach(column.uid, { ...parent, position: { type: 'after', target } }, options);
          continue;
        }
        if (!isMatch(existing, { use: column.use, stepParams: { fieldSettings: column.stepParams.fieldSettings } }))
          continue;
        const defaults = column.stepParams.tableColumnSettings;
        const stepParams = merge({}, { tableColumnSettings: { width: defaults.width } }, existing.stepParams);
        if (
          previousTitles[fieldPath] &&
          get(existing, 'stepParams.tableColumnSettings.title.title') === previousTitles[fieldPath]
        )
          merge(stepParams, { tableColumnSettings: { title: defaults.title } });
        await models.upsertModel({ uid: column.uid, stepParams }, options);
        if (fieldPath === 'shipment') await models.attach(column.uid, { ...parent, position: 'last' }, options);
      }
      const actions = table.subModels?.actions;
      if (!Array.isArray(actions)) return;
      for (const action of actions) {
        if (
          action.uid === uid + 'search' &&
          action.use === 'CollectionSearchActionModel' &&
          action.props?.searchPlaceholder === 'Поиск по всем данным'
        )
          await models.upsertModel(
            { uid: action.uid, props: { ...action.props, searchPlaceholder: 'Поиск заказов' } },
            options,
          );
        if (
          action.uid === uid + 'create' &&
          action.use === 'AddNewActionModel' &&
          action.props?.title === 'Добавить новый'
        )
          await models.upsertModel(
            {
              uid: action.uid,
              props: { ...action.props, title: 'Новый заказ' },
              stepParams: merge({}, action.stepParams, { buttonSettings: { general: { title: 'Новый заказ' } } }),
            },
            options,
          );
      }
    });
  }
}
