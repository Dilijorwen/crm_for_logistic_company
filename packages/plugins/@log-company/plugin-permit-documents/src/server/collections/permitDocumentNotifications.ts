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
  name: 'permit_document_notifications',
  autoGenId: false,
  timestamps: false,
  migrationRules: ['schema-only', 'overwrite'],
  fields: [
    { name: 'notification_key', type: 'string', primaryKey: true },
    { name: 'title', type: 'string', allowNull: false },
    { name: 'content', type: 'text', allowNull: false },
    { name: 'queued_at', type: 'date', allowNull: false },
    { name: 'sent_at', type: 'date' },
  ],
  indexes: [{ fields: ['sent_at', 'queued_at'] }],
});
