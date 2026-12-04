/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';
import type { Transaction } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import { createCargoOrdersTable } from '../infrastructure/metadata/cargoOrdersTable';
import { fillCargoPageModelParents } from '../infrastructure/metadata/cargoPageModelParents';

export default class extends Migration {
  on = 'afterSync';

  async up() {
    const models = this.db.getRepository('flowModels');
    await this.db.sequelize.transaction(async (transaction) => {
      const blocks = await this.db.sequelize.query<{ uid: string; stepParams: Record<string, unknown> | null }>(
        `SELECT uid, options->'stepParams' AS "stepParams"
           FROM "flowModels" WHERE options->>'use' = 'CargoOrdersBlockModel'`,
        { type: QueryTypes.SELECT, transaction },
      );
      if (!blocks.length) return;
      const flow = models as typeof models & {
        upsertModel(model: Record<string, unknown>, options: { transaction: Transaction }): Promise<unknown>;
      };
      for (const { uid, stepParams } of blocks) {
        const table = createCargoOrdersTable(uid);
        await flow.upsertModel({ ...table, stepParams: { ...stepParams, ...table.stepParams } }, { transaction });
      }
      await fillCargoPageModelParents(
        this.db,
        transaction,
        blocks.map(({ uid }) => uid),
      );
    });
  }
}
