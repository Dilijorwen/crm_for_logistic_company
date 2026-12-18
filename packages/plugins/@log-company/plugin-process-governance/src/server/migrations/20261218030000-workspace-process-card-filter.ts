/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';
import logisticsWorkItems from '../collections/logisticsWorkItems';
import { LOGISTICS_WORKSPACE_VIEW_WITH_CARD_NUMBERS_SQL } from '../infrastructure/read-model/LogisticsWorkspaceViewSql';

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    if (this.db.sequelize.getDialect() !== 'postgres') return;
    await this.db.sequelize.transaction(async (transaction) => {
      await this.db.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
      await this.db.sequelize.query(LOGISTICS_WORKSPACE_VIEW_WITH_CARD_NUMBERS_SQL, { transaction });
      if (!this.db.getCollection('fields')) return;
      const fields = this.db.getRepository('fields');
      const filter = { collectionName: logisticsWorkItems.name, name: 'process_card_number' };
      if (await fields.findOne({ filter, transaction })) return;
      const definition = logisticsWorkItems.fields?.find((field) => field.name === filter.name);
      if (!definition) throw new Error('Не найдено поле номера карточки внутри процесса.');
      await fields.create({ values: { ...filter, ...definition }, transaction });
    });
  }
}
