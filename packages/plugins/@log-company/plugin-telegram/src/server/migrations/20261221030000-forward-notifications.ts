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
    const deliveries = this.db.getCollection('lc_telegram_deliveries');
    await links.sync({ alter: { drop: false } });
    await deliveries.sync({ alter: { drop: false } });
    const table = deliveries.model.getTableName();
    const query = this.db.sequelize.getQueryInterface();
    await this.db.sequelize.transaction(async (transaction) => {
      const references = await query.getForeignKeyReferencesForTable(table, { transaction });
      for (const [field, target, key] of [
        ['user_id', 'lc_telegram_links', 'userId'],
        ['message_id', 'notificationInAppMessages', 'id'],
      ]) {
        const collection = this.db.getCollection(target);
        const name = 'lc_telegram_delivery_' + field + '_fk';
        if (
          !collection ||
          (Array.isArray(references) && references.some((reference) => reference.constraintName === name))
        )
          continue;
        await query.addConstraint(table, {
          type: 'foreign key',
          name,
          fields: [field],
          references: { table: collection.model.getTableName(), field: collection.getField(key).columnName() },
          onDelete: 'CASCADE',
          onUpdate: 'CASCADE',
          transaction,
        });
      }
      // On upgrade, start at deployment time. Re-running this migration must not skip unsent notifications.
      await links.model.update(
        { notificationsSince: new Date() },
        {
          where: { telegramId: { [Op.ne]: null }, notificationsSince: null },
          transaction,
        },
      );
    });
  }
}
