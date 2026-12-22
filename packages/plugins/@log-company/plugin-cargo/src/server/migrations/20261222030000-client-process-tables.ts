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
import { clientDirectories, directoryProcessItem } from '../infrastructure/metadata/directoryProcessColumn';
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
        const columns = saved.subModels?.columns;
        const card = await models.findModelById(grid, options);
        const items = card?.subModels?.items;
        if (!Array.isArray(columns) || card?.use !== 'DetailsGridModel' || !Array.isArray(items)) continue;
        const relation = { stepParams: { fieldSettings: { init: { ...resource, fieldPath } } } };
        const target = directoryProcessItem(directory);
        const existing = items.find((item) => item.uid === detail || isMatch(item, relation));
        if (existing) {
          if (!isMatch(existing, target)) continue;
        } else {
          if (
            (await models.findModelById(detail, options)) ||
            (await models.findModelById(target.subModels.field.uid, options))
          )
            continue;
          await models.upsertModel({ ...target, parentId: grid, subKey: 'items', subType: 'array' }, options);
        }
        // Only retire the matching stock column after the card is available.
        const old = columns.find((item) => item.uid === column);
        if (
          old &&
          isMatch(old, {
            ...relation,
            use: 'TableColumnModel',
            subModels: { field: { use: 'ClientProcessLinksFieldModel', uid: column + 'links' } },
          })
        ) {
          await models.remove(column, options);
        }
      }
    });
  }
}
