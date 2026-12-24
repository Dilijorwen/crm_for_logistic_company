/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import type { TableBlockModel } from '@nocobase/client';
import { DATA_SOURCE_DIRTY_EVENT, FlowEngine, MultiRecordResource } from '@nocobase/flow-engine';
import { expect, it, vi } from 'vitest';
import type { Order } from '../../../entities/cargo';
import { CARGO_ORDERS_CHANGED } from '../model';
import { useCargoRegistry } from '../useCargoRegistry';

const app = { flowEngine: new FlowEngine() };
const api = {};
vi.mock('@nocobase/client', () => ({ useApp: () => app, useAPIClient: () => api }));
vi.mock('@log-company/plugin-process-governance/client', () => ({
  LOGISTICS_RECORDS_CHANGED: 'log-company:logistics-records-changed',
}));

function setup() {
  const view = new FlowEngine();
  const resource = view.createResource(MultiRecordResource<Order>);
  resource.setDataSourceKey('main');
  resource.setResourceName('cargo_orders');
  const order: Order = {
    id: 5,
    client_id: 2,
    status: 'transit',
    shipment_id: null,
    goods: [{ name: 'Чай', quantity: 1 }],
  };
  resource.setData([order]).setMeta({ count: 1 });
  const table = { resource, flowEngine: view } as unknown as TableBlockModel;
  const run = vi.spyOn(resource, 'runAction').mockResolvedValue({ data: [], meta: { count: 0 } });
  const hook = renderHook(() => useCargoRegistry(table, false));
  act(() => hook.result.current.toggle(order));
  return { ...hook, resource, run, view, order };
}

it('сбрасывает выбор только после успешного удаления заказов и не повторяет запрос таблицы', async () => {
  const { result, resource, order, view, run, rerender } = setup();
  resource.setSelectedRows([order]);
  act(() => result.current.link([order]));
  view.emitter.emit(DATA_SOURCE_DIRTY_EVENT, { dataSourceKey: 'main', resourceNames: ['shipments'] });
  run.mockRejectedValueOnce(new Error('offline'));
  await expect(resource.destroy([order.id])).rejects.toThrow('offline');
  expect(resource.getSelectedRows()).toEqual([order]);
  await act(async () => resource.destroy([order.id]));
  rerender();
  expect(result.current.selected).toEqual([]);
  expect(result.current.linking).toBeUndefined();
  expect(result.current.current).toBeUndefined();
  expect(run.mock.calls.map(([action]) => action)).toEqual(['destroy', 'destroy', 'list']);
});

it('обновляет товары открытого заказа после сохранения в другом окне приложения', async () => {
  const { result, run, order, resource, rerender, unmount } = setup();
  const goods = [...order.goods, { name: 'Кофе', quantity: 3 }];
  run.mockResolvedValue({ data: [{ ...order, goods }], meta: { count: 1 } });
  act(() => {
    app.flowEngine.emitter.emit(CARGO_ORDERS_CHANGED);
  });
  await waitFor(() => expect(resource.getData()[0].goods).toEqual(goods));
  rerender();
  expect(result.current.current?.goods).toEqual(goods);
  unmount();
  app.flowEngine.emitter.emit(CARGO_ORDERS_CHANGED);
  expect(run).toHaveBeenCalledOnce();
});
