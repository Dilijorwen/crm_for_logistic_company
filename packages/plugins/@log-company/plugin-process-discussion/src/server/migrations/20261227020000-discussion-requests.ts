/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Op } from '@nocobase/database';
import { Migration } from '@nocobase/server';

const requestId = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|cf:[0-9a-f]{32})$/;

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    const { sequelize } = this.db;
    const requests = this.db.getCollection('transport_run_comment_requests');
    const comments = this.db.getCollection('transport_run_comments');
    const inbox = this.db.getCollection('notificationInAppMessages');
    await requests.sync();
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `INSERT INTO ${requests.getRealTableName(true)} (request_id)
         SELECT mention_request FROM ${comments.getRealTableName(true)} WHERE mention_request IS NOT NULL
         ON CONFLICT (request_id) DO NOTHING`,
        { transaction },
      );
      // Older deleted comments may still have a neutral inbox notice. Keep only its retry key.
      if (!inbox || !(await sequelize.getQueryInterface().tableExists(inbox.model.getTableName(), { transaction })))
        return;
      let cursor: string | undefined;
      for (;;) {
        const page = await inbox.model.findAll({
          attributes: ['id', 'options'],
          where: {
            channelName: ['log_company_discussion_mentions', 'log_company_process_messages'],
            ...(cursor && { id: { [Op.gt]: cursor } }),
          },
          order: [['id', 'ASC']],
          limit: 1000,
          transaction,
        });
        if (!page.length) break;
        const keys = new Set<string>();
        for (const row of page) {
          const options = row.get('options') as { discussionNotice?: unknown } | null;
          const key = options?.discussionNotice;
          if (typeof key === 'string' && requestId.test(key)) keys.add(key);
        }
        if (keys.size)
          await requests.model.bulkCreate(
            [...keys].map((request_id) => ({ request_id })),
            { ignoreDuplicates: true, transaction },
          );
        cursor = String(page[page.length - 1].get('id'));
      }
    });
  }
}
