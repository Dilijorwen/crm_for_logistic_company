/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';
import { DataTypes } from '@nocobase/database';

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    const { sequelize } = this.db;
    if (sequelize.getDialect() !== 'postgres') return;
    await sequelize.transaction(async (transaction) => {
      const table = 'transport_run_comments';
      const query = sequelize.getQueryInterface();
      const options = { transaction, logging: false as const };
      const columns = await query.describeTable(table, options);
      if (!columns.mention_data)
        await query.addColumn(table, 'mention_data', { type: DataTypes.JSON, allowNull: true }, { transaction });
      if (!columns.mention_request)
        await query.addColumn(
          table,
          'mention_request',
          { type: DataTypes.STRING(36), allowNull: true },
          { transaction },
        );
      await sequelize.query(
        'CREATE UNIQUE INDEX IF NOT EXISTS transport_run_comments_mention_request_idx ON transport_run_comments (mention_request)',
        { transaction },
      );
    });
  }
}
