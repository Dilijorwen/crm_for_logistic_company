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
  name: 'lc_telegram_links',
  title: 'Привязки Telegram',
  hidden: true,
  autoGenId: false,
  timestamps: false,
  migrationRules: ['schema-only'],
  fields: [
    { name: 'userId', type: 'bigInt', primaryKey: true, allowNull: false },
    { name: 'botId', type: 'bigInt' },
    { name: 'telegramId', type: 'bigInt', unique: true },
    { name: 'notificationsSince', type: 'date' },
    { name: 'chatsSince', type: 'date' },
    { name: 'digest', type: 'string', length: 64, unique: true },
    { name: 'expiresAt', type: 'date' },
  ],
});
