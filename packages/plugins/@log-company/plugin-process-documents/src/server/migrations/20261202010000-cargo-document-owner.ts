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

  async up() {
    const query = this.db.sequelize.getQueryInterface();
    await this.db.sequelize.transaction(async (transaction) => {
      for (const [table, parent] of [
        ['process_documents', 'folder_id'],
        ['process_document_folders', 'parent_folder_id'],
      ]) {
        const columns = await query.describeTable(table);
        if (!columns.cargo_order_id) {
          await query.addColumn(table, 'cargo_order_id', { type: DataTypes.BIGINT }, { transaction });
        }
        await this.db.sequelize.query(
          `insert into fields (key, name, type, "collectionName", options)
           values (:key, 'cargo_order_id', 'bigInt', :table, '{"hidden":true}')
           on conflict ("collectionName", name) do nothing;
           create index if not exists ${table}_cargo_folder_idx
             on ${table}(cargo_order_id, ${parent}) where cargo_order_id is not null;
           alter table ${table} add constraint ${table}_cargo_owner_check
             check (cargo_order_id is null or
               (shipment_id is null and process_id is null and transport_run_id is null
                and draft_token is null and company_id is null and company_area is null));
          `,
          { replacements: { table, key: `${table}_cargo_order_id` }, transaction },
        );
        const [needsForeignKey] = await this.db.sequelize.query(
          `select 1 where to_regclass('cargo_orders') is not null and not exists
             (select 1 from pg_constraint where conrelid = cast(:table as regclass) and conname = :constraint)`,
          { replacements: { table, constraint: `${table}_cargo_order_fk` }, transaction },
        );
        if (needsForeignKey.length) {
          await query.addConstraint(table, {
            name: `${table}_cargo_order_fk`,
            fields: ['cargo_order_id'],
            type: 'foreign key',
            references: { table: 'cargo_orders', field: 'id' },
            onDelete: 'RESTRICT',
            onUpdate: 'NO ACTION',
            transaction,
          });
        }
      }
    });
  }
}
