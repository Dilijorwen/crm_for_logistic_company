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
    const links = this.db.getCollection('lc_telegram_links');
    const table = links.model.getTableName();
    const column = links.getField('botId').columnName();
    const query = this.db.sequelize.getQueryInterface();
    if ((await query.describeTable(table))[column]) return;
    // Older versions never recorded the bot. The current token cannot identify the original recipient.
    await query.addColumn(table, column, { type: DataTypes.BIGINT, allowNull: true });
  }
}
