/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Transaction } from '@nocobase/database';
import { Migration } from '@nocobase/server';

type ColumnOptions = {
  use?: string;
  stepParams?: {
    fieldSettings?: { init?: { dataSourceKey?: string; collectionName?: string; fieldPath?: string } };
  };
};

type ColumnRepository = {
  findModelById(
    uid: string,
    context: { transaction: Transaction },
  ): Promise<{ subModels?: { field?: unknown } } | null>;
  upsertModel(options: Record<string, unknown>, context: { transaction: Transaction }): Promise<unknown>;
};

export default class RestorePermitCategoryTableDisplay extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    if (!this.db.getCollection('flowModels') || !this.db.getCollection('flowModelTreePath')) return;
    await this.db.sequelize.transaction(async (transaction) => {
      const repository = this.db.getRepository('flowModels');
      const flowModels = repository as unknown as ColumnRepository;
      const models: Model[] = await repository.find({ fields: ['uid', 'options'], transaction });
      for (const model of models) {
        const options: ColumnOptions | undefined = model.get('options');
        const init = options?.stepParams?.fieldSettings?.init;
        if (
          options?.use !== 'TableColumnModel' ||
          (init?.dataSourceKey ?? 'main') !== 'main' ||
          init?.collectionName !== 'permit_documents' ||
          init.fieldPath !== 'category'
        )
          continue;

        const columnUid = String(model.get('uid'));
        const column = await flowModels.findModelById(columnUid, { transaction });
        if (!column || column.subModels?.field) continue;

        // The column renders its field submodel. The saved component setting alone leaves cells empty.
        await flowModels.upsertModel(
          { use: 'DisplayEnumFieldModel', parentId: columnUid, subKey: 'field', subType: 'object' },
          { transaction },
        );
      }
    });
  }
}
