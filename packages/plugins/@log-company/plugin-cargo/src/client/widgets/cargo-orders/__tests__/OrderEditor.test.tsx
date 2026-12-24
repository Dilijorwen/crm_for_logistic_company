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
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderEditor } from '../ui/OrderEditor';
import { shipmentFilter, type Order } from '../../../entities/cargo';

const { update, create, access } = vi.hoisted(() => ({ update: vi.fn(), create: vi.fn(), access: { allowAll: true } }));

const engine = new FlowEngine();
const api = {
  auth: { role: 'test', token: 'test-session' },
  resource: () => ({ update, create }),
  request: async () => ({
    data: {
      data: {
        allowAll: access.allowAll,
        resources: ['cargo_orders'],
        actions: {
          'cargo_orders:list': {},
          'cargo_orders:create': { whitelist: ['goods'] },
          'cargo_orders:update': { whitelist: ['upd_number'] },
        },
      },
    },
  }),
};
engine.context.defineProperty('api', { value: api });
const nativeApp = {
  getComponent: (name: string) => (name === 'CargoOrderDocuments' ? OrderDocuments : undefined),
  flowEngine: engine,
  context: engine.context,
};

function OrderDocuments({ orderId, clientId }: { orderId: string; clientId?: string }) {
  return <div data-client-id={clientId}>Папка Карго / КГ-{orderId}</div>;
}

vi.mock('@log-company/plugin-process-governance/client', async () => ({
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui/DecimalInput')),
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui/WorkspaceEditorHeader')),
}));
vi.mock('@nocobase/client', async (importOriginal) => ({
  DatePicker: (await importOriginal<typeof import('@nocobase/client')>()).DatePicker,
  useApp: () => nativeApp,
  useAPIClient: () => api,
  useRequest: () => ({ data: undefined, loading: false, error: undefined }),
}));
vi.mock('../ui/ReferenceSelect', () => ({
  ReferenceSelect: ({
    value,
    onChange,
    id,
    disabled,
  }: {
    value?: string;
    onChange?: (value: string) => void;
    id?: string;
    disabled?: boolean;
  }) => (
    <select value={value ?? ''} disabled={disabled} id={id} onChange={(event) => onChange?.(event.target.value)}>
      <option value="">Выбрать</option>
      <option value="12">Тестовый клиент</option>
    </select>
  ),
}));

const order: Order = {
  id: 8,
  client_id: '12',
  status: 'calculation',
  goods: [{ name: 'Лампа', quantity: 1 }],
  upd_number: '00013',
  upd_date: '2026-12-03',
  payments: [{ date: '2026-11-15', number: '0042', amount: '400.15', company_id: '3' }],
};

describe('карточка карго', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    access.allowAll = true;
  });
  it.each([
    { record: undefined, heading: 'Новый заказ карго', action: 'Создать заказ' },
    { record: order, heading: 'Заказ КГ-8', action: 'Сохранить заказ' },
  ])('открывает «$heading» с общей шапкой и возвратом в реестр', async ({ record, heading, action }) => {
    const close = vi.fn();
    const saved = vi.fn();
    render(<OrderEditor fromRegistry order={record} onSaved={saved} onClose={close} />);
    const navigation = await screen.findByRole('navigation', { name: 'Навигация по заказу' });
    const back = screen.getByRole('button', { name: 'К списку заказов' });
    expect(navigation).toContainElement(back);
    expect(navigation).toContainElement(screen.getByRole('heading', { name: heading }));
    expect(navigation).toContainElement(screen.getByRole('button', { name: action }));
    expect(navigation).not.toContainElement(screen.getByLabelText('Клиент'));
    fireEvent.click(back);
    expect(close).toHaveBeenCalledOnce();
    expect(saved).not.toHaveBeenCalled();
  });

  it('creates an order with a client from the directory and its goods, without a shipment or responsible', async () => {
    create.mockResolvedValue({ data: { data: order } });
    const saved = vi.fn();
    render(<OrderEditor onSaved={saved} />);
    fireEvent.change(await screen.findByLabelText('Клиент'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Товар'), { target: { value: 'Лампа' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(8));
    expect(create).toHaveBeenCalledWith({ values: { client_id: '12', goods: [{ name: 'Лампа', quantity: 1 }] } });
  });
  it('создаёт заказ из карточки ДТ с привязкой в том же запросе', async () => {
    create.mockResolvedValueOnce({ data: { data: { ...order, shipment_id: '510' } } });
    const saved = vi.fn();
    render(<OrderEditor shipmentId="510" onSaved={saved} />);
    fireEvent.change(await screen.findByLabelText('Клиент'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Товар'), { target: { value: 'Лампа' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(8));
    expect(create).toHaveBeenCalledWith({
      values: { client_id: '12', shipment_id: '510', goods: [{ name: 'Лампа', quantity: 1 }] },
    });
    expect(update).not.toHaveBeenCalled();
  });
  it('оставляет ввод и не подтверждает создание без номера заказа в ответе', async () => {
    create.mockResolvedValueOnce({ data: { data: {} } });
    const saved = vi.fn();
    render(<OrderEditor onSaved={saved} />);
    fireEvent.change(await screen.findByLabelText('Клиент'), { target: { value: '12' } });
    const product = screen.getByLabelText('Товар');
    fireEvent.change(product, { target: { value: 'Лампа' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать заказ' }));
    expect(await screen.findByText(/Проверьте список заказов/)).toBeTruthy();
    expect(saved).not.toHaveBeenCalled();
    expect(product).toHaveValue('Лампа');
  });

  it('only writes edited allowed fields, leaves payments intact and keeps the edit on a failed save', async () => {
    access.allowAll = false;
    update.mockRejectedValueOnce(new Error('Ошибка')).mockResolvedValueOnce({ data: { data: [order] } });
    const saved = vi.fn();
    render(<OrderEditor onSaved={saved} order={order} />);
    expect(((await screen.findByLabelText('Товар')) as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Номер УПД'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    expect(await screen.findByText(/Не удалось сохранить заказ/)).toBeTruthy();
    expect(saved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(8));
    expect(update.mock.calls).toEqual([
      [{ filterByTk: 8, values: { upd_number: null } }],
      [{ filterByTk: 8, values: { upd_number: null } }],
    ]);
  });
  it('передаёт только исходные строки изменённого списка и сохраняет ввод при конфликте', async () => {
    update.mockRejectedValueOnce({ response: { status: 409 } });
    const saved = vi.fn();
    render(<OrderEditor order={order} onSaved={saved} />);
    const payment = (await screen.findByLabelText('№ ПП')) as HTMLInputElement;
    fireEvent.change(payment, { target: { value: '0055' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(update.mock.calls[0][0]).toEqual({
      filterByTk: 8,
      values: {
        payments: [expect.objectContaining({ number: '0055' })],
        cargoOriginalRows: { payments: [expect.objectContaining({ number: '0042' })] },
      },
    });
    expect(await screen.findByText(/изменены другим пользователем/)).toBeTruthy();
    expect(saved).not.toHaveBeenCalled();
    expect(payment.value).toBe('0055');
  });
  it('не подтверждает сохранение, если заказ удалён до отправки формы', async () => {
    update.mockResolvedValueOnce({ data: { data: [] } });
    const saved = vi.fn();
    render(<OrderEditor order={order} onSaved={saved} />);
    const product = (await screen.findByLabelText('Товар')) as HTMLInputElement;
    fireEvent.change(product, { target: { value: 'Стол' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(saved).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0].values.cargoOriginalRows).toEqual({ goods: [{ name: 'Лампа', quantity: 1 }] });
    expect(await screen.findByText(/Заказ удалён или недоступен/)).toBeTruthy();
    expect(product.value).toBe('Стол');
  });
  it('оставляет Enter полю, форматирует сумму и сохраняет десятичную строку только по кнопке', async () => {
    update.mockResolvedValue({ data: { data: [order] } });
    const onClose = vi.fn();
    render(<OrderEditor order={order} onSaved={vi.fn()} onClose={onClose} />);
    const amount = (await screen.findByLabelText('Выставлено клиенту, ₽')) as HTMLInputElement;
    fireEvent.focus(amount);
    fireEvent.change(amount, { target: { value: '₽ 685,263.41#' } });
    expect(amount.value).toBe('685263,41');
    fireEvent.change(amount, { target: { value: '685 263,41 руб.' } });
    expect(amount.value).toBe('685263,41');
    fireEvent.keyDown(amount, { key: 'Enter', code: 'Enter' });
    expect(amount.form).toBeNull();
    expect(update).not.toHaveBeenCalled();
    fireEvent.blur(amount);
    expect(amount.value).toBe('685\u00a0263,41');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ filterByTk: 8, values: { billed_rub: '685263.41' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(['-1 250,00', '−123', '1e3', '15+20', '2,5.6'])(
    'сохраняет ошибочный ввод %s для исправления, не отправляя платёж',
    async (value) => {
      update.mockResolvedValue({ data: { data: [order] } });
      const saved = vi.fn();
      render(<OrderEditor order={order} onSaved={saved} />);
      const amount = await screen.findByLabelText('Сумма, ₽');
      fireEvent.change(amount, { target: { value } });
      fireEvent.blur(amount);
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
      expect(await screen.findByText('Введите неотрицательное число')).toBeTruthy();
      expect(amount).toHaveValue(value);
      expect(update).not.toHaveBeenCalled();
      expect(saved).not.toHaveBeenCalled();
      fireEvent.change(amount, { target: { value: '1 250,00 ₽' } });
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
      await waitFor(() => expect(saved).toHaveBeenCalledWith(order.id));
      expect(update.mock.calls[0][0].values.payments[0].amount).toBe('1250.00');
    },
  );

  it('не отправляет искажённые необязательные суммы и не меняет данные во время сохранения', async () => {
    let failSave!: (error: Error) => void;
    update.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failSave = reject;
      }),
    );
    render(<OrderEditor order={order} onSaved={vi.fn()} onClose={vi.fn()} />);
    const amount = await screen.findByLabelText('Выставлено клиенту, ₽');
    const save = screen.getByRole('button', { name: 'Сохранить заказ' });
    fireEvent.change(amount, { target: { value: '1e3' } });
    fireEvent.click(save);
    expect(await screen.findByText('Введите неотрицательное число')).toBeTruthy();
    expect(update).not.toHaveBeenCalled();
    fireEvent.change(amount, { target: { value: '012,34' } });
    fireEvent.click(save);
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    for (const label of ['Номер УПД', 'Сумма, ₽', 'Товар', 'Клиент', 'Выставлено клиенту, ₽']) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Закрыть заказ' })).toBeDisabled();
    failSave(new Error('Ошибка сети'));
    expect(await screen.findByText(/Не удалось сохранить заказ/)).toBeTruthy();
    expect(amount).toBeEnabled();
    expect(amount).toHaveValue('012,34');
  });

  it('показывает три знака курса и считает затраты по отправляемому значению', async () => {
    update.mockResolvedValue({ data: { data: [order] } });
    const existing: Order = {
      ...order,
      china_currency: 'CNY',
      china_payment: '100',
      china_purchase_rate: '12.34567891',
    };
    render(<OrderEditor order={existing} onSaved={vi.fn()} />);
    const rate = (await screen.findByLabelText('Курс покупки')) as HTMLInputElement;
    expect(rate.value).toBe('12,346');
    fireEvent.focus(rate);
    expect(rate.value).toBe('12,346');
    fireEvent.change(rate, { target: { value: '12.1234' } });
    expect(rate.value).toBe('12,123');
    fireEvent.blur(rate);
    expect(await screen.findByText('1 212,30 ₽')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ filterByTk: 8, values: { china_purchase_rate: '12.123' } }),
    );
  });

  it('opens an order outside the current write scope in read-only mode', async () => {
    const close = vi.fn();
    render(<OrderEditor order={{ ...order, canUpdate: false }} onSaved={vi.fn()} onClose={close} />);
    expect(((await screen.findByLabelText('Номер УПД')) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Сохранить заказ' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть заказ' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('открывает документы по запросу и сохраняет введённые данные формы', async () => {
    update.mockResolvedValue({ data: { data: [order] } });
    render(<OrderEditor order={order} onSaved={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText('Номер УПД'), { target: { value: '00014' } });
    expect(screen.queryByText('Папка Карго / КГ-8')).toBeNull();

    const documents = screen.getByRole('button', { name: /Документы заказа/ });
    fireEvent.click(documents);
    expect((await screen.findByText('Папка Карго / КГ-8')).getAttribute('data-client-id')).toBe('12');
    fireEvent.click(documents);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));

    await waitFor(() => expect(update).toHaveBeenCalledWith({ filterByTk: 8, values: { upd_number: '00014' } }));
  });

  it('отображает даты УПД и платежа в формате ДД.ММ.ГГГГ и сохраняет календарную дату', async () => {
    update.mockResolvedValue({ data: { data: [order] } });
    render(<OrderEditor order={order} onSaved={vi.fn()} />);
    const updDate = (await screen.findByLabelText('Дата УПД')) as HTMLInputElement;
    expect(updDate.value).toBe('03.12.2026');
    expect((screen.getByLabelText('Дата платежа') as HTMLInputElement).value).toBe('15.11.2026');

    fireEvent.focus(updDate);
    fireEvent.change(updDate, { target: { value: '07.12.2026' } });
    fireEvent.keyDown(updDate, { key: 'Enter', code: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить заказ' }));

    await waitFor(() => expect(update).toHaveBeenCalledWith({ filterByTk: 8, values: { upd_date: '2026-12-07' } }));
  });

  it('prevents submission from the native create popup when the role cannot set the required client', async () => {
    access.allowAll = false;
    const onClose = vi.fn();
    render(<OrderEditor onSaved={vi.fn()} onClose={onClose} />);
    expect(await screen.findByText(/Для создания заказа нужен доступ/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Создать заказ' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });

  it('searches by shipment number, invoice and declaration without passing an oversized integer to PostgreSQL', () => {
    expect(shipmentFilter(' № 33 ')?.$or).toContainEqual({ shipment_number: 33 });
    expect(shipmentFilter('99999999999')?.$or).toEqual([
      { invoice_number: { $includes: '99999999999' } },
      { declaration_number: { $includes: '99999999999' } },
      { application_number: { $includes: '99999999999' } },
      { 'chinese_client.name': { $includes: '99999999999' } },
      { 'runs.vehicle.registration_number': { $includes: '99999999999' } },
    ]);
  });
});
