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
  name: 'lc_telegram_chat_deliveries',
  title: 'Доставка сообщений чатов в Telegram',
  hidden: true,
  autoGenId: false,
  timestamps: false,
  migrationRules: ['schema-only'],
  fields: [
    { name: 'user_id', type: 'bigInt', primaryKey: true, allowNull: false },
    { name: 'message_id', type: 'bigInt', primaryKey: true, allowNull: false },
    { name: 'part', type: 'integer', primaryKey: true, allowNull: false },
    { name: 'member_id', type: 'bigInt', allowNull: false },
    { name: 'attachment_id', type: 'bigInt' },
    { name: 'telegram_message_id', type: 'bigInt' },
    { name: 'attempts', type: 'integer', allowNull: false, defaultValue: 0 },
    { name: 'next_attempt_at', type: 'date' },
  ],
  indexes: [
    { name: 'lc_tg_chat_due', fields: ['next_attempt_at', 'message_id', 'part'] },
    { name: 'lc_tg_chat_target', unique: true, fields: ['user_id', 'telegram_message_id'] },
  ],
});
