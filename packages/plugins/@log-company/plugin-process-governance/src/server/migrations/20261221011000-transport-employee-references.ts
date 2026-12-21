/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';

// NocoBase may sync the columns before the migration that adds them with references.
export default class extends Migration {
  on = 'afterLoad';

  async up() {
    const sequelize = this.db.sequelize;
    if (sequelize.getDialect() !== 'postgres') return;
    await sequelize.transaction(async (transaction) => {
      await sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
      const schema = sequelize.getQueryInterface();
      const references = await schema.getForeignKeyReferencesForTable('transport_runs', { transaction });
      if (!Array.isArray(references)) throw new Error('Не удалось проверить связи ответственных за ТС.');
      for (const column of ['manager_id', 'declarant_id']) {
        if (references.some((ref: { columnName?: string }) => ref.columnName === column)) continue;
        await schema.addConstraint('transport_runs', {
          fields: [column],
          type: 'foreign key',
          name: `transport_runs_${column}_fk`,
          references: { table: 'users', field: 'id' },
          onDelete: 'SET NULL',
          onUpdate: 'CASCADE',
          transaction,
        });
      }
    });
  }
}
