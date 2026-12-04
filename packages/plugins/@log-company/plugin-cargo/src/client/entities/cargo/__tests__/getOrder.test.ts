/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { APIClient } from '@nocobase/client';
import { expect, it } from 'vitest';
import { getOrder } from '../api';

it.each([
  [undefined, false],
  [{ allowedActions: { update: [9] } }, false],
  [{ allowedActions: { update: ['8'] } }, true],
] as const)('учитывает права NocoBase на выбранный заказ: %j', async (meta, expected) => {
  const api = new APIClient({
    adapter: async (config) => ({
      config,
      data: { data: { id: 8 }, meta },
      status: 200,
      statusText: 'OK',
      headers: {},
    }),
  });
  expect((await getOrder(api, 8)).canUpdate).toBe(expected);
});
