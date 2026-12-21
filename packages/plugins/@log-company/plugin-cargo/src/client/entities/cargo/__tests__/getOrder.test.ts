/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { APIClient } from '@nocobase/client';
import { expect, it, vi } from 'vitest';
import { getOrder, updateOrder } from '../api';

function orderClient(data: unknown, meta?: unknown) {
  return new APIClient({
    adapter: async (config) => ({
      config,
      data: { data, meta },
      status: 200,
      statusText: 'OK',
      headers: {},
    }),
  });
}

it.each([
  [undefined, false],
  [{ allowedActions: { update: [9] } }, false],
  [{ allowedActions: { update: '8' } }, false],
  [{ allowedActions: { update: [['8']] } }, false],
  [{ allowedActions: { update: ['8'] } }, true],
] as const)('учитывает права NocoBase на выбранный заказ: %j', async (meta, expected) => {
  const api = orderClient({ id: 8 }, meta);
  expect((await getOrder(api, 8)).canUpdate).toBe(expected);
});

it.each([undefined, null, '', true, 9, ['8'], 1e30].map((id) => ({ id })))(
  'не открывает заказ с неверным идентификатором в ответе: %j',
  async ({ id }) => {
    await expect(getOrder(orderClient({ id }, { allowedActions: { update: [8] } }), 8)).rejects.toThrow();
  },
);

it('сопоставляет строковый идентификатор заказа с числом', async () => {
  expect((await getOrder(orderClient({ id: '8' }), 8)).id).toBe('8');
});

it('сохраняет большие номера строками и не запрашивает заказ с округлённым номером', async () => {
  const id = '9007199254740993';
  const api = orderClient({ id }, { allowedActions: { update: [id] } });
  const order = await getOrder(api, id);
  expect(order).toEqual({ id, canUpdate: true });
  const resource = vi.spyOn(api, 'resource');
  await expect(getOrder(api, Number(id))).rejects.toThrow('номер заказа');
  await expect(updateOrder(api, { ...order, id: Number(id) }, { upd_number: '5' })).rejects.toThrow('номер заказа');
  expect(resource).not.toHaveBeenCalled();
});
