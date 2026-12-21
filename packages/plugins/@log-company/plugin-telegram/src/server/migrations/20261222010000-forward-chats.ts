/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Op } from '@nocobase/database';
import { Migration } from '@nocobase/server';

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    const links = this.db.getCollection('lc_telegram_links');
    await links.sync({ alter: { drop: false } });
    const query = this.db.sequelize.getQueryInterface();
    for (const name of ['lc_telegram_chat_deliveries', 'lc_telegram_chat_replies']) {
      const collection = this.db.getCollection(name);
      await collection.sync({ alter: { drop: false } });
      const table = collection.model.getTableName();
      const references = await query.getForeignKeyReferencesForTable(table);
      const constraint = name + '_link_fk';
      if (Array.isArray(references) && references.some((key) => key.constraintName === constraint)) continue;
      await query.addConstraint(table, {
        name: constraint,
        type: 'foreign key',
        fields: ['user_id'],
        references: { table: links.model.getTableName(), field: links.getField('userId').columnName() },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      });
    }
    await links.model.update(
      { chatsSince: new Date() },
      { where: { telegramId: { [Op.ne]: null }, chatsSince: null } },
    );
  }
}
