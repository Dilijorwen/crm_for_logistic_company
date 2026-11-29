/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';

const references = [
  { table: 'process_documents', field: 'folder_id', constraint: 'process_documents_folder_id_fk' },
  {
    table: 'process_document_folders',
    field: 'parent_folder_id',
    constraint: 'process_document_folders_parent_folder_id_fk',
  },
] as const;

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    await this.db.sequelize.transaction(async (transaction) => {
      for (const { table, field, constraint } of references) {
        await this.db.sequelize.query(`create index if not exists ${table}_${field}_idx on ${table} (${field})`, {
          transaction,
        });
        // Legacy dangling references are kept for reconciliation, while new writes must link to an existing folder.
        await this.db.sequelize.query(
          `alter table ${table} add constraint ${constraint}
             foreign key (${field}) references process_document_folders(id)
             deferrable initially deferred not valid`,
          { transaction },
        );
        const [dangling] = await this.db.sequelize.query(
          `select 1 from ${table} source
             left join process_document_folders parent on parent.id = source.${field}
             where source.${field} is not null and parent.id is null limit 1`,
          { transaction },
        );
        if (!dangling.length) {
          await this.db.sequelize.query(`alter table ${table} validate constraint ${constraint}`, { transaction });
        }
      }
    });
  }
}
