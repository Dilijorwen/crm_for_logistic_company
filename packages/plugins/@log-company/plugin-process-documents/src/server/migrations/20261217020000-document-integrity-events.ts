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
import { documentEventsTable } from '../infrastructure/persistence/nocobase/NocoBaseDocumentJournal';

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    const query = this.db.sequelize.getQueryInterface();
    await this.db.sequelize.transaction(async (transaction) => {
      await query.createTable(
        documentEventsTable,
        {
          id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
          occurred_at: { type: DataTypes.DATE, allowNull: false },
          owner: { type: DataTypes.STRING, allowNull: false },
          actor_id: { type: DataTypes.BIGINT, allowNull: false },
          target: { type: DataTypes.STRING, allowNull: false },
          target_id: { type: DataTypes.BIGINT, allowNull: false },
          title: { type: DataTypes.TEXT, allowNull: false },
          next_title: { type: DataTypes.TEXT, allowNull: true },
          kind: { type: DataTypes.STRING, allowNull: false },
        },
        { transaction },
      );
      await query.addIndex(documentEventsTable, ['target', 'target_id', 'id'], { transaction });
    });
  }
}
