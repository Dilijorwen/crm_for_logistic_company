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
const update = vi.fn();
const resource = vi.fn((name: string) => {
  if (name === 'cargo_orders') return { list, get, update };
  if (name === 'shipments') return { get: async () => ({ data: { data: { id: shipmentId, shipment_number: 8 } } }) };
  throw new Error('Неожиданный ресурс: ' + name);
});
const checkRole = vi.fn();
const api = { auth: { role: 'cargo', token: 'test-session' }, resource, request: checkRole };
const engine = new FlowEngine();
engine.context.defineProperty('api', { value: api });
const app = { flowEngine: engine, context: engine.context, getComponent: () => undefined };
let readableShipmentField: string | null;
function roleResponse(editable = false) {
  const fields = readableShipmentField ? ['goods', readableShipmentField] : ['goods'];
  return {
    data: {
      data: {
        resources: ['cargo_orders'],
        actions: { 'cargo_orders:view': { fields }, ...(editable && { 'cargo_orders:update': { fields } }) },
        actionAlias: { list: 'view' },
      },
    },
  };
}

vi.mock(
  '@log-company/plugin-process-governance/client',
  () => import('../../../../../../plugin-process-governance/src/client/shared/ui/DecimalInput'),
);
vi.mock('@nocobase/client', async () => ({
  useApp: () => app,
  useAPIClient: () => api,
  useRequest: (await import('ahooks')).useRequest,
}));

async function expandOrders(count = 2) {
  const section = await screen.findByRole('button', { name: new RegExp('Заказы карго · ' + count + '$') });
  expect(section.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(section);
  expect(section.getAttribute('aria-expanded')).toBe('true');
}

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
      await expandOrders();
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

  it('обновляет заказы и папки поставки только после успешной отвязки', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    get.mockResolvedValue({ data: { data: orders[1], meta: { allowedActions: { update: [22] } } } });
    update.mockResolvedValueOnce({ data: { data: [] } }).mockResolvedValueOnce({ data: { data: [{ id: 22 }] } });
    const onOrderSaved = vi.fn();
    render(<CargoShipmentOrders shipmentId={shipmentId} onOrderSaved={onOrderSaved} />);
    await expandOrders();
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отвязать' }));
    const save = screen.getByRole('button', { name: 'Сохранить заказ' });
    fireEvent.click(save);
    expect(await screen.findByText(/Заказ удалён или недоступен/)).toBeTruthy();
    expect(onOrderSaved).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledOnce();
    list.mockResolvedValueOnce({ data: { data: [orders[0]], meta: { count: 1 } } });
    fireEvent.click(save);
    await waitFor(() => expect(onOrderSaved).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith({ filterByTk: 22, values: { shipment_id: null } });
    expect((await screen.findByRole('button', { name: /Заказы карго · 1$/ })).getAttribute('aria-expanded')).toBe(
      'true',
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'КГ-22' })).toBeNull());
  });

  it('скрывает секцию у пустой поставки и после отвязки последнего заказа', async () => {
    readableShipmentField = 'shipment_id';
    checkRole.mockImplementation(async () => roleResponse(true));
    const empty = { data: { data: [], meta: { count: 0 } } };
    list
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce({ data: { data: [orders[1]], meta: { count: 1 } } })
      .mockResolvedValueOnce(empty);
    get.mockResolvedValueOnce({ data: { data: orders[1], meta: { allowedActions: { update: [22] } } } });
    update.mockResolvedValueOnce({ data: { data: [{ id: 22 }] } });
    const { container, rerender } = render(<CargoShipmentOrders shipmentId="509" />);
    await waitFor(() => expect(list).toHaveBeenCalledOnce());
    expect(container.firstChild).toBeNull();
    rerender(<CargoShipmentOrders shipmentId={shipmentId} />);
    await expandOrders(1);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отвязать' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(container.firstChild).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('позволяет вернуться после удаления заказа другим пользователем', async () => {
    readableShipmentField = 'shipment_id';
    get.mockResolvedValueOnce({ data: { data: null } });
    const onOrderSaved = vi.fn();
    render(<CargoShipmentOrders shipmentId={shipmentId} onOrderSaved={onOrderSaved} />);
    await expandOrders();
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-22' }));
    expect(await screen.findByText('Не удалось открыть заказ')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onOrderSaved).not.toHaveBeenCalled();
  });

  it.each([
    { next: 22, failed: false },
    { next: 21, failed: false },
    { next: 22, failed: true },
  ])('не теряет новый ввод при позднем ответе после Esc ($next, ошибка $failed)', async ({ next, failed }) => {
    readableShipmentField = null;
    checkRole.mockImplementation(async () => roleResponse(true));
    get.mockImplementation(async ({ filterByTk }) => ({
      data: { data: orders.find(({ id }) => id === filterByTk), meta: { allowedActions: { update: [filterByTk] } } },
    }));
    let finish!: () => void;
    update.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        finish = () => (failed ? reject(new Error('Ошибка сети')) : resolve({ data: { data: [{ id: 21 }] } }));
      }),
    );
    render(<CargoOrders />);
    fireEvent.click(await screen.findByRole('button', { name: 'КГ-21' }));
    fireEvent.change(await screen.findByLabelText('Товар'), { target: { value: 'Первый ввод' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', keyCode: 27 });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'КГ-' + next }));
    fireEvent.change(await screen.findByLabelText('Товар'), { target: { value: 'Новый ввод' } });
    await act(async () => finish());
    expect(screen.getByLabelText('Товар')).toHaveValue('Новый ввод');
    expect(screen.queryByText(/Не удалось сохранить заказ/)).toBeNull();
    expect(list).toHaveBeenCalledTimes(failed ? 1 : 2);
  });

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
