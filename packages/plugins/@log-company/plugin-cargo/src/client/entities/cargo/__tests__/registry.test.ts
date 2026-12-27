/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { APIClient } from '@nocobase/client';
import { FlowContext, MultiRecordResource } from '@nocobase/flow-engine';
import { expect, it, vi } from 'vitest';
import { bindCargoOrders, listUnboundOrders, type Order } from '../api';
import { applyRegistryTab, listCargoCards, otherOrderCount } from '../registry';

vi.mock(
  '@log-company/plugin-process-governance/client',
  async () => await import('../../../../../../plugin-process-governance/src/client/shared/lib/workspace-record'),
);

it('считает вторую вкладку с тем же поиском, ограничением области и фильтром, не меняя активную', async () => {
  const resource = new MultiRecordResource<Order>(new FlowContext());
  const userFilter = { shipment_id: { $notEmpty: true } };
  const scope = { status: 'issued' };
  resource.addFilterGroup('scope', scope);
  resource.addFilterGroup('filter', userFilter);
  resource.addRequestParameter('searchTerm', 'подсветка');
  applyRegistryTab(resource, 'bound');
  const list = vi.spyOn(resource, 'runAction').mockResolvedValue({ data: [], meta: { count: 0 } });
  expect(await otherOrderCount(resource, 'bound')).toBe(0);
  expect(list).toHaveBeenCalledWith('searchCurrentCollection', {
    method: 'get',
    params: expect.objectContaining({
      filter: JSON.stringify({ $and: [scope, userFilter, { shipment_id: { $empty: true } }] }),
      searchTerm: 'подсветка',
    }),
  });
  resource.removeRequestParameter('searchTerm');
  await otherOrderCount(resource, 'bound');
  expect(list).toHaveBeenLastCalledWith('list', expect.anything());
  expect(resource.getFilter()).toEqual({ $and: [scope, userFilter, { shipment_id: { $notEmpty: true } }] });
  resource.setPage(3);
  resource.setSelectedRows([{ id: 1 } as Order]);
  applyRegistryTab(resource, 'free');
  expect(resource.getSelectedRows()).toEqual([]);
  expect(resource.getPage()).toBe(1);
  applyRegistryTab(resource);
  expect(resource.getFilter()).toEqual({ $and: [scope, userFilter] });
});

it('отправляет один POST с точными уникальными номерами и проверяет подтверждённое количество', async () => {
  const id = '9007199254740993';
  const calls: unknown[] = [];
  const api = new APIClient({
    adapter: async (config) => {
      calls.push({ url: config.url, method: config.method, body: JSON.parse(config.data) });
      return { config, data: { data: { count: 2 } }, status: 200, statusText: 'OK', headers: {} };
    },
  });
  await bindCargoOrders(api, '12', [1, '1', id]);
  expect(calls).toEqual([
    {
      url: expect.stringContaining('cargo_orders:bindToShipment'),
      method: 'post',
      body: { shipmentId: '12', orderIds: ['1', id] },
    },
  ]);
  await expect(bindCargoOrders(api, '12', [])).rejects.toThrow('Выберите');
  await expect(bindCargoOrders(api, '12', [Number(id)])).rejects.toThrow('Выберите');
  expect(calls).toHaveLength(1);
  await expect(bindCargoOrders(api, '12', [id])).rejects.toThrow('не подтвердил');
});

it('не ищет по скрытому клиенту, ищет по КГ только среди свободных заказов', async () => {
  const list = vi.fn().mockResolvedValue({ data: { data: [], meta: { count: 0 } } });
  const api = { resource: () => ({ list }) } as unknown as APIClient;
  await listUnboundOrders(api, 1, 'Соколов', { client: false, status: false });
  expect(list).not.toHaveBeenCalled();
  await listUnboundOrders(api, 2, 'КГ-101', { client: false, status: false });
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({
      filter: { shipment_id: { $empty: true }, $or: [{ id: '101' }] },
      page: 2,
      fields: ['id', 'shipment_id'],
      appends: [],
    }),
  );
});

it('при подборе ДТ передаёт номер с экрана до разбиения списка карточек на страницы', async () => {
  const shipments = vi.fn().mockResolvedValue({ data: { data: [{ id: 400 }], meta: { count: 16 } } });
  const workspace = vi.fn().mockResolvedValue({
    data: {
      data: [{ id: '9:400', shipment_number: 400 }],
      meta: { workspace: { trips: [{ number: 12, runIds: ['9'], cardNumbers: { 400: 3 } }] } },
    },
  });
  const orders = vi.fn().mockResolvedValue({ data: { data: [], meta: { count: 0 } } });
  const api = {
    resource: (name: string) => ({
      list: name === 'shipments' ? shipments : name === 'logistics_work_items' ? workspace : orders,
    }),
  } as unknown as APIClient;
  const page = await listCargoCards(api, 2, ' № 3 ', () => true);
  expect(shipments).toHaveBeenCalledOnce();
  expect(shipments).toHaveBeenCalledWith(expect.objectContaining({ page: 2, pageSize: 15, workspaceCardSearch: '3' }));
  expect(shipments.mock.calls[0][0]).not.toHaveProperty('filter');
  expect(page).toMatchObject({
    meta: { count: 16 },
    data: [{ id: '400', processCardNumber: 3, processNumber: 12 }],
  });
});
