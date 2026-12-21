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
  name: 'lc_telegram_deliveries',
  title: 'Доставка уведомлений Telegram',
  hidden: true,
  autoGenId: false,
  timestamps: false,
  migrationRules: ['schema-only'],
  fields: [
    { name: 'message_id', type: 'uuid', primaryKey: true, allowNull: false },
    { name: 'user_id', type: 'bigInt', allowNull: false },
    { name: 'attempts', type: 'integer', allowNull: false, defaultValue: 0 },
    { name: 'next_attempt_at', type: 'date' },
  ],
  indexes: [
    { name: 'lc_telegram_delivery_due', fields: ['next_attempt_at', 'message_id'] },
    { name: 'lc_telegram_delivery_user', fields: ['user_id'] },
  ],
});
