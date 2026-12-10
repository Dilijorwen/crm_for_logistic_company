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
import { permitDocumentWorkspaceFields, permitDocumentWorkspaceIndex } from '../collections/permitDocuments';

const COLLECTION = 'permit_documents';

export default class AddPermitWorkspaceSections extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    const queryInterface = this.db.sequelize.getQueryInterface();
    const columns = await queryInterface.describeTable(COLLECTION);
    await this.db.sequelize.transaction(async (transaction) => {
      if (!columns.workspace_section) {
        await queryInterface.addColumn(
          COLLECTION,
          'workspace_section',
          { type: DataTypes.STRING, allowNull: false, defaultValue: 'active' },
          { transaction },
        );
      }
      if (!columns.workspace_manual) {
        await queryInterface.addColumn(
          COLLECTION,
          'workspace_manual',
          { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
          { transaction },
        );
      }
      await this.db.sequelize.query(
        `update permit_documents set workspace_section = 'archived'
         where status in ('suspended', 'terminated') and workspace_section = 'active' and not workspace_manual`,
        { transaction },
      );

      const { name, fields } = permitDocumentWorkspaceIndex;
      const indexes = (await queryInterface.showIndex(COLLECTION, { transaction })) as Array<{ name: string }>;
      if (!indexes.some((index) => index.name === name)) {
        await queryInterface.addIndex(COLLECTION, fields, { name, transaction });
      }

      const metadata = this.db.getRepository('fields');
      for (const field of permitDocumentWorkspaceFields) {
        const collectionName = COLLECTION;
        const existing = await metadata.findOne({ filter: { collectionName, name: field.name }, transaction });
        if (!existing) await metadata.create({ values: { ...field, collectionName }, transaction });
      }
    });
  }
}
