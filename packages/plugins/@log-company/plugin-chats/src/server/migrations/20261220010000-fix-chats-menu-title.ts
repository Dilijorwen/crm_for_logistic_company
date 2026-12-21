/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';

export default class extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    // Desktop routes display this old expression literally. Never replace a title chosen by an administrator.
    await this.db.getRepository('desktopRoutes').update({
      filter: {
        schemaUid: 'lcchatsmain',
        type: 'link',
        title: '{{t("Chats", { ns: "@log-company/plugin-chats" })}}',
      },
      values: { title: 'Чаты' },
    });
  }
}
