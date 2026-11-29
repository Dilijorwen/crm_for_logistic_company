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
import { draftReceiptsTable } from '../infrastructure/persistence/nocobase/NocoBaseFormDocumentReceipts';

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    await this.db.sequelize.transaction(async (transaction) => {
      const query = this.db.sequelize.getQueryInterface();
      await query.createTable(
        draftReceiptsTable,
        {
          token: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
          expires_at: { type: DataTypes.DATE, allowNull: false },
        },
        { transaction },
      );
      await query.addIndex(draftReceiptsTable, ['expires_at'], { transaction });
    });
  }

  async down(): Promise<void> {
    await this.db.sequelize.getQueryInterface().dropTable(draftReceiptsTable);
  }
}
