/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';

const originalIndexes = [
  ['telegramId', 'lc_telegram_links_account'],
  ['digest', 'lc_telegram_links_digest'],
] as const;

interface Index {
  name: string;
  unique: boolean;
  fields: { attribute: string }[];
  definition?: string;
}

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    const links = this.db.getCollection('lc_telegram_links');
    // SyncRunner reconciles single-column indexes against the field's unique flag on each startup.
    await links.sync({ alter: { drop: false } });
    const table = links.model.getTableName();
    const query = this.db.sequelize.getQueryInterface();
    await this.db.sequelize.transaction(async (transaction) => {
      const indexes = (await query.showIndex(table, { transaction })) as Index[];
      for (const [field, original] of originalIndexes) {
        const column = links.getField(field).columnName();
        const matching = indexes.filter(
          (index) =>
            index.unique &&
            index.fields.length === 1 &&
            index.fields[0].attribute === column &&
            !index.definition?.includes(' WHERE '),
        );
        if (!matching.length) {
          await query.addIndex(table, [column], { name: original, unique: true, transaction });
        } else if (matching.length > 1 && matching.some((index) => index.name === original)) {
          // A clean install also ran the first migration, which added a second index on the same field.
          await query.removeIndex(table, original, { transaction });
        }
      }
    });
  }
}
