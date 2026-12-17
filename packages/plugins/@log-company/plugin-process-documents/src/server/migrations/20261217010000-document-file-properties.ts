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
    const columns = await query.describeTable('process_documents');
    if (!columns.file_properties) {
      await query.addColumn('process_documents', 'file_properties', { type: DataTypes.JSONB, allowNull: true });
    }
  }
}
