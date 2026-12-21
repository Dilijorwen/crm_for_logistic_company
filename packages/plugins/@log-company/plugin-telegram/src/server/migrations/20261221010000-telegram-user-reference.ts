/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';

const name = 'lc_telegram_links_user_fk';

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    const links = this.db.getCollection('lc_telegram_links');
    const users = this.db.getCollection('users');
    await links.sync({ alter: { drop: false } });
    const query = this.db.sequelize.getQueryInterface();
    const table = links.model.getTableName();
    await this.db.sequelize.transaction(async (transaction) => {
      const indexes = await query.showIndex(table, { transaction });
      for (const [field, indexName] of [
        ['telegramId', 'lc_telegram_links_account'],
        ['digest', 'lc_telegram_links_digest'],
      ]) {
        if (Array.isArray(indexes) && indexes.some((index) => index.name === indexName && index.unique)) continue;
        await query.addIndex(table, [links.getField(field).columnName()], {
          name: indexName,
          unique: true,
          transaction,
        });
      }
      const references = await query.getForeignKeyReferencesForTable(table, { transaction });
      if (Array.isArray(references) && references.some((key) => key.constraintName === name)) return;
      await query.addConstraint(table, {
        transaction,
        type: 'foreign key',
        name,
        fields: [links.getField('userId').columnName()],
        references: { table: users.model.getTableName(), field: users.getField('id').columnName() },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      });
    });
  }

  async down(): Promise<void> {
    const table = this.db.getCollection('lc_telegram_links').model.getTableName();
    const query = this.db.sequelize.getQueryInterface();
    await this.db.sequelize.transaction(async (transaction) => {
      await query.removeConstraint(table, name, { transaction });
      await query.removeIndex(table, 'lc_telegram_links_account', { transaction });
      await query.removeIndex(table, 'lc_telegram_links_digest', { transaction });
    });
  }
}
