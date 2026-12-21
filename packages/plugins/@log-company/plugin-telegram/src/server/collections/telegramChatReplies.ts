/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { defineCollection } from '@nocobase/database';

export default defineCollection({
  name: 'lc_telegram_chat_replies',
  title: 'Обработанные ответы Telegram',
  hidden: true,
  autoGenId: false,
  timestamps: false,
  migrationRules: ['schema-only'],
  fields: [
    { name: 'user_id', type: 'bigInt', primaryKey: true, allowNull: false },
    { name: 'telegram_message_id', type: 'bigInt', primaryKey: true, allowNull: false },
  ],
});
