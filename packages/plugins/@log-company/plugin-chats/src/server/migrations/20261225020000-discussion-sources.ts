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

// Private storage, deliberately not a collection or an association exposed by the REST API.
export default class extends Migration {
  on = 'afterSync';

  async up() {
    const { sequelize } = this.db;
    const schema = sequelize.getQueryInterface();
    await sequelize.transaction(async (transaction) => {
      if (!(await schema.tableExists('chat_message_sources', { transaction }))) {
        await schema.createTable(
          'chat_message_sources',
          {
            message_id: {
              type: DataTypes.BIGINT,
              primaryKey: true,
              references: { model: 'chat_messages', key: 'id' },
              onDelete: 'CASCADE',
            },
            source_kind: { type: DataTypes.STRING(16), allowNull: false },
            source_id: { type: DataTypes.BIGINT, allowNull: false },
            request_key: { type: DataTypes.STRING(80), allowNull: true },
            version: { type: DataTypes.STRING(64), allowNull: true },
          },
          { transaction },
        );
      }
      await sequelize.query(
        'CREATE UNIQUE INDEX IF NOT EXISTS chat_message_sources_request_idx ON chat_message_sources (request_key)',
        { transaction },
      );
    });
  }
}
