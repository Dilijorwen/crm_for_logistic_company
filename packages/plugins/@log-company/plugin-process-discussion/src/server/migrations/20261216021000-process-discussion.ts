/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';
import { DataTypes } from '@nocobase/database';

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    const db = this.db;
    if (db.sequelize.getDialect() !== 'postgres') return;
    await db.sequelize.transaction(async (transaction) => {
      const table = 'transport_run_comments';
      const query = db.sequelize.getQueryInterface();
      const options = { transaction, logging: false as const };
      const columns = await query.describeTable(table, options);
      if (!columns.process_number)
        await query.addColumn(table, 'process_number', { type: DataTypes.INTEGER, allowNull: true }, { transaction });
      await db.sequelize.query(
        `
        ALTER TABLE transport_run_comments ALTER COLUMN transport_run_id DROP NOT NULL;
        CREATE INDEX IF NOT EXISTS transport_run_comments_process_created_idx ON transport_run_comments (process_number, "createdAt");
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='transport_run_comments'::regclass AND conname='transport_run_comments_one_owner') THEN
            ALTER TABLE transport_run_comments ADD CONSTRAINT transport_run_comments_one_owner CHECK (
              (transport_run_id IS NOT NULL AND process_number IS NULL) OR
              (transport_run_id IS NULL AND process_number IS NOT NULL AND process_number > 0)
            );
          END IF;
        END $$;
      `,
        { transaction },
      );
    });
  }
}
