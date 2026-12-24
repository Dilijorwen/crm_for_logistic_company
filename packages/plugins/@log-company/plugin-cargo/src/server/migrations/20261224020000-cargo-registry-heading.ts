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
    const uid = 'lccargoorderspage';
    await this.db.sequelize.transaction(async (transaction) => {
      const page = await models.findModelById(uid, { transaction });
      if (!page || page.use !== 'RootPageModel') return;
      const general = 'pageSettings.general';
      // Keep explicit title preferences set in the designer.
      if (
        page.props?.title != null ||
        page.props?.displayTitle != null ||
        get(page.stepParams, general + '.title') != null ||
        get(page.stepParams, general + '.displayTitle') != null
      )
        return;
      const stepParams = merge({}, page.stepParams, { pageSettings: { general: { displayTitle: false } } });
      await models.upsertModel({ uid, stepParams }, { transaction });
    });
  }
}
