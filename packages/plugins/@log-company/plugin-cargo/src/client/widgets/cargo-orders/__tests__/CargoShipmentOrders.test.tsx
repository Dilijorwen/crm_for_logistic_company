/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { FlowEngine } from '@nocobase/flow-engine';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CargoOrders, CargoShipmentOrders } from '../ui/CargoOrders';

const shipmentId = '510';
const orders = [
  { id: 21, shipment_id: shipmentId, goods: [{ name: 'Лампа', quantity: 1 }] },
  { id: 22, shipment_id: shipmentId, goods: [{ name: 'Стол', quantity: 2 }] },
];
const list = vi.fn();
const get = vi.fn();
const resource = vi.fn((name: string) => {
  if (name === 'cargo_orders') return { list, get };
  if (name === 'shipments') return { get: async () => ({ data: { data: { id: shipmentId, shipment_number: 8 } } }) };
  throw new Error('Неожиданный ресурс: ' + name);
});
const checkRole = vi.fn();
const api = { auth: { role: 'cargo', token: 'test-session' }, resource, request: checkRole };
const engine = new FlowEngine();
engine.context.defineProperty('api', { value: api });
const app = { flowEngine: engine, context: engine.context, getComponent: () => undefined };
let readableShipmentField: string | null;
function roleResponse() {
  const fields = readableShipmentField ? ['goods', readableShipmentField] : ['goods'];
  return {
    data: {
      data: {
        resources: ['cargo_orders'],
        actions: { 'cargo_orders:view': { fields } },
        actionAlias: { list: 'view' },
      },
    },
  };
}

vi.mock('@nocobase/client', async () => ({
  useApp: () => app,
  useAPIClient: () => api,
  useRequest: (await import('ahooks')).useRequest,
}));

describe('заказы карго в карточке поставки', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.auth.role = 'cargo';
    checkRole.mockImplementation(async () => roleResponse());
    list.mockResolvedValue({ data: { data: orders, meta: { count: orders.length } } });
    get.mockResolvedValue({ data: { data: orders[1], meta: { allowedActions: { update: [] } } } });
  });

  it.each(['shipment_id', 'shipment'])(
    'показывает два связанных заказа при доступе к %s и открывает выбранный',
    async (field) => {
      readableShipmentField = field;
      render(<CargoShipmentOrders shipmentId={shipmentId} />);
      const selected = await screen.findByRole('button', { name: 'КГ-22' });
      expect(screen.getByRole('button', { name: 'КГ-21' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Создать заказ' })).toBeNull();
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ filter: { shipment_id: shipmentId } }));
      fireEvent.click(selected);
      const dialog = within(await screen.findByRole('dialog', { name: 'Заказ КГ-22' }));
      expect(await dialog.findByDisplayValue('Стол')).toBeTruthy();
      expect(get).toHaveBeenCalledWith(expect.objectContaining({ filterByTk: 22 }));
    },
  );

  it('скрывает блок и не запрашивает заказы при закрытой связи с поставкой', async () => {
    readableShipmentField = null;
    const { container } = render(<CargoShipmentOrders shipmentId={shipmentId} />);
    await waitFor(() => {
      expect(checkRole).toHaveBeenCalledWith(expect.objectContaining({ url: 'roles:check' }));
      expect(container.firstChild).toBeNull();
    });
    expect(resource).not.toHaveBeenCalledWith('cargo_orders');
    expect(list).not.toHaveBeenCalled();
  });

  it('ожидает ответа сервера, различает ошибку и отказ и позволяет повторить запрос', async () => {
    let failRequest!: (error: Error) => void;
    checkRole.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failRequest = reject;
        }),
    );
    render(<CargoOrders />);
    await waitFor(() => expect(checkRole).toHaveBeenCalled());
    expect(screen.queryByText('Нет доступа к заказам карго')).toBeNull();
    expect(list).not.toHaveBeenCalled();
    failRequest(new Error('Ошибка сети'));
    const retry = await screen.findByRole('button', { name: 'Повторить' });
    expect(screen.queryByText('Нет доступа к заказам карго')).toBeNull();
    checkRole.mockResolvedValueOnce({ data: { data: { resources: [], actions: {} } } });
    fireEvent.click(retry);
    expect(await screen.findByText('Нет доступа к заказам карго')).toBeTruthy();
    expect(list).not.toHaveBeenCalled();
  });

  it('использует права просмотра и создания из стратегии роли выбранного источника данных', async () => {
    api.auth.role = 'admin';
    checkRole.mockResolvedValueOnce({
      data: {
        data: { actionAlias: { list: 'view' } },
        meta: { dataSources: { main: { strategy: { actions: ['view', 'create'] } } } },
      },
    });
    render(<CargoOrders />);
    expect(await screen.findByRole('button', { name: 'Создать заказ' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'КГ-21' })).toBeTruthy();
  });

  it('применяет ответ текущей роли и игнорирует запоздалые полные права предыдущей', async () => {
    let finish!: (payload: unknown) => void;
    checkRole.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { rerender } = render(<CargoOrders />);
    await waitFor(() => expect(checkRole).toHaveBeenCalledTimes(1));
    api.auth.role = 'new-role';
    checkRole.mockResolvedValueOnce({ data: { data: {} } });
    rerender(<CargoOrders />);
    expect(await screen.findByText('Нет доступа к заказам карго')).toBeTruthy();
    await act(async () => {
      finish({ data: { data: { allowAll: true } } });
    });
    expect(screen.queryByRole('button', { name: 'Создать заказ' })).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });
});
