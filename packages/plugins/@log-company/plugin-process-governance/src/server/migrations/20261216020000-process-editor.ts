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
import type { WorkspaceFlowTree } from '../infrastructure/metadata/LogisticsWorkspaceNativeModels';

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<WorkspaceFlowTree | null>;
  upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }, options: Options): Promise<unknown>;
}

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    if (!this.db.getCollection('flowModels')) return;
    const models = this.db.getRepository('flowModels') as unknown as Models;
    await this.db.sequelize.transaction(async (transaction) => {
      const options: Options = { transaction, includeAsyncNode: true };
      const tab = await models.findModelById('lcwsruntab', options);
      const settings = tab?.stepParams?.pageTabSettings as { tab?: { title?: string } } | undefined;
      if (tab && settings?.tab?.title === 'Транспортное средство') {
        await models.upsertModel(
          {
            uid: tab.uid,
            stepParams: {
              ...tab.stepParams,
              pageTabSettings: { ...settings, tab: { ...settings.tab, title: 'Процесс' } },
            },
          },
          options,
        );
      }
      for (const uid of ['lcwscreaterungridsection0', 'lcwsrunformgridsection0']) {
        const section = await models.findModelById(uid, options);
        if (section?.use === 'DividerItemModel') {
          await models.upsertModel({ uid, use: 'LogisticsWorkspaceVehicleSectionModel' }, options);
        }
      }
    });
  }
}
