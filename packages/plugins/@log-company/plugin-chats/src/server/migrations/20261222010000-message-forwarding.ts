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
  on = 'afterSync';

  async up() {
    const schema = this.db.sequelize.getQueryInterface();
    const columns = await schema.describeTable('chat_messages');
    await this.db.sequelize.transaction(async (transaction) => {
      for (const name of ['forwarded_from', 'forward_key']) {
        if (!columns[name])
          await schema.addColumn('chat_messages', name, { type: DataTypes.STRING, allowNull: true }, { transaction });
      }
      await this.db.sequelize.query(
        'create unique index if not exists chat_messages_forward_key_unique on chat_messages(forward_key) where forward_key is not null',
        { transaction },
      );
    });
  }
}
