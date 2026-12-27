/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { BelongsToManyRepository } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import { WORKSPACE_REPORTS_PATH, WORKSPACE_REPORTS_UID } from '../../shared/workspace';

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    const routes = this.db.getRepository('desktopRoutes');
    await this.db.sequelize.transaction(async (transaction) => {
      const existing = await routes.findOne({ filter: { schemaUid: WORKSPACE_REPORTS_UID }, transaction });
      if (existing) return;

      // The desktopRoutes sort field appends new top-level items without moving existing entries.
      const route = await routes.create({
        transaction,
        values: {
          title: 'Отчёты',
          type: 'link',
          schemaUid: WORKSPACE_REPORTS_UID,
          icon: 'BarChartOutlined',
          options: { href: WORKSPACE_REPORTS_PATH, openInNewWindow: false },
        },
      });
      // afterCreate grants allowNewMenu roles automatically. Root sees all routes without an explicit grant.
      const roles = this.db.getRepository<BelongsToManyRepository>('desktopRoutes.roles', route.get('id'));
      await roles.set({ tk: [], transaction });
    });
  }
}
