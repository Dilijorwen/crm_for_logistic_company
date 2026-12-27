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
  name: 'transport_run_comment_requests',
  title: 'Ключи отправленных сообщений обсуждения',
  hidden: true,
  autoGenId: false,
  timestamps: false,
  migrationRules: ['schema-only'],
  fields: [{ type: 'string', name: 'request_id', length: 36, primaryKey: true, allowNull: false }],
});
