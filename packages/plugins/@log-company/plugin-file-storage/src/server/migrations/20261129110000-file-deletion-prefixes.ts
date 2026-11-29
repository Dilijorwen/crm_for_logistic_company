/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DataTypes } from '@nocobase/database';
import { Migration } from '@nocobase/server';

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    const query = this.db.sequelize.getQueryInterface();
    await this.db.sequelize.transaction(async (transaction) => {
      await query.addColumn(
        'log_company_file_deletions',
        'match_prefix',
        {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        },
        { transaction },
      );
      await query.addColumn(
        'log_company_file_deletions',
        'local_storage_id',
        {
          type: DataTypes.BIGINT,
          allowNull: true,
        },
        { transaction },
      );
    });
  }
}
