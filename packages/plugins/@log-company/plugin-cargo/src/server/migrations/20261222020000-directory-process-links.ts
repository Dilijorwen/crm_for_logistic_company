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
import { clientDirectories, directoryProcessColumn } from '../infrastructure/metadata/directoryProcessColumn';
import type { ClientDirectoryModel } from '../infrastructure/metadata/russianClientsTable';

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<ClientDirectoryModel | null>;
  upsertModel(
    model: ClientDirectoryModel & { parentId: string; subKey: string; subType: string },
    options: Options,
  ): Promise<unknown>;
  remove(uid: string, options: Options): Promise<void>;
}

export default class extends Migration {
  on = 'afterSync';

  async up() {
    const models = this.db.getRepository('flowModels') as unknown as Models;
    await this.db.sequelize.transaction(async (transaction) => {
      const options = { transaction, includeAsyncNode: true as const };
      for (const directory of clientDirectories) {
        const { table, column, grid, detail, collectionName, fieldPath } = directory;
        const saved = await models.findModelById(table, options);
        const resource = { dataSourceKey: 'main', collectionName };
        if (!saved || !isMatch(saved, { use: 'TableBlockModel', stepParams: { resourceSettings: { init: resource } } }))
          continue;
        const relation = { stepParams: { fieldSettings: { init: { ...resource, fieldPath } } } };
        const columns = saved.subModels?.columns;
        if (!Array.isArray(columns)) continue;
        const existing = columns.find((item) => item.uid === column || isMatch(item, relation));
        if (existing) {
          if (
            existing.uid !== column ||
            !isMatch(existing, relation) ||
            !isMatch(existing.subModels ?? {}, { field: { use: 'ClientProcessLinksFieldModel' } })
          )
            continue;
        } else {
          const model = directoryProcessColumn(directory);
          if (
            (await models.findModelById(column, options)) ||
            (await models.findModelById(model.subModels.field.uid, options))
          )
            continue;
          await models.upsertModel({ ...model, parentId: table, subKey: 'columns', subType: 'array' }, options);
        }
        const items = (await models.findModelById(grid, options))?.subModels?.items;
        const item = Array.isArray(items) && items.find((child) => child.uid === detail);
        if (item && item.use === 'DetailsItemModel' && isMatch(item, relation)) await models.remove(detail, options);
      }
    });
  }
}
