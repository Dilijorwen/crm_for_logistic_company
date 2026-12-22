/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Transaction } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import { isMatch } from 'lodash';
import type { ClientDirectoryModel } from '../infrastructure/metadata/russianClientsTable';

interface DirectoryModels {
  findModelById(uid: string, options: { transaction: Transaction }): Promise<ClientDirectoryModel | null>;
  remove(uid: string, options: { transaction: Transaction }): Promise<void>;
}

// Only the two original directory columns. Copies and fields in client cards have their own UIDs.
const columns = [
  { table: '667a4b32bc1', uid: 'd68c569c3b8', collectionName: 'chinese_clients', fieldPath: 'shipments' },
  {
    table: 'lccargoclientstable',
    uid: 'lccargoclientscargo_orders',
    collectionName: 'russian_clients',
    fieldPath: 'cargo_orders',
  },
];

export default class extends Migration {
  on = 'afterSync';

  async up() {
    const models = this.db.getRepository('flowModels') as unknown as DirectoryModels;
    await this.db.sequelize.transaction(async (transaction) => {
      for (const { table, uid, collectionName, fieldPath } of columns) {
        const directory = await models.findModelById(table, { transaction });
        const items = directory?.subModels?.columns;
        if (directory?.use !== 'TableBlockModel' || !Array.isArray(items)) continue;
        const column = items.find((item) => item.uid === uid);
        const init = { dataSourceKey: 'main', collectionName, fieldPath };
        if (column?.use === 'TableColumnModel' && isMatch(column, { stepParams: { fieldSettings: { init } } })) {
          await models.remove(uid, { transaction });
        }
      }
    });
  }
}
