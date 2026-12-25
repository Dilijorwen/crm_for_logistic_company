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

// Private references. Only removal of the destination message may cascade.
export default class extends Migration {
  on = 'afterSync';
  async up() {
    const { sequelize } = this.db;
    const schema = sequelize.getQueryInterface();
    await sequelize.transaction(async (transaction) => {
      if (await schema.tableExists('chat_message_links', { transaction })) return;
      await schema.createTable(
        'chat_message_links',
        {
          message_id: {
            type: DataTypes.BIGINT,
            primaryKey: true,
            references: { model: 'chat_messages', key: 'id' },
            onDelete: 'CASCADE',
          },
          position: { type: DataTypes.SMALLINT, primaryKey: true },
          kind: { type: DataTypes.STRING(24), allowNull: false },
          owner_id: { type: DataTypes.BIGINT, allowNull: false },
          file_id: { type: DataTypes.BIGINT, allowNull: false },
          company_id: { type: DataTypes.BIGINT, allowNull: true },
          fingerprint: { type: DataTypes.STRING(64), allowNull: false },
        },
        { transaction },
      );
    });
  }
}
