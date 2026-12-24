/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Repository, Transaction } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import { get, merge } from 'lodash';
import type { ClientDirectoryModel } from '../infrastructure/metadata/russianClientsTable';

interface PageModels extends Repository {
  findModelById(uid: string, options: { transaction: Transaction }): Promise<ClientDirectoryModel | null>;
  upsertModel(model: object, options: { transaction: Transaction }): Promise<unknown>;
}

export default class extends Migration {
  on = 'afterSync';

  async up() {
    const models = this.db.getRepository<PageModels>('flowModels');
    const uid = 'lccargoordersblockcolid';
    await this.db.sequelize.transaction(async (transaction) => {
      const column = await models.findModelById(uid, { transaction });
      if (
        column?.use !== 'TableColumnModel' ||
        get(column.stepParams, 'fieldSettings.init.collectionName') !== 'cargo_orders' ||
        get(column.stepParams, 'fieldSettings.init.fieldPath') !== 'id' ||
        get(column.stepParams, 'tableColumnSettings.title.title') !== 'Заказ'
      )
        return;
      const defaultWidth = get(column.stepParams, 'tableColumnSettings.width.width') === 76;
      const stepParams = merge({}, column.stepParams, {
        tableColumnSettings: {
          title: { title: 'Номер заказа' },
          ...(defaultWidth && { width: { width: 148 } }),
        },
      });
      await models.upsertModel({ uid, stepParams }, { transaction });
    });
  }
}
