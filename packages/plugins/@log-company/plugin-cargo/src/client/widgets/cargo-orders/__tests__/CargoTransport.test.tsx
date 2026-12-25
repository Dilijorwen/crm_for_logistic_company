/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { App, Table, type TableProps } from 'antd';
import type { TableBlockModel } from '@nocobase/client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { WorkspaceViewHost } from '@log-company/plugin-process-governance/client';
import type { CargoTransportInfo, Order } from '../../../entities/cargo';
import { CargoOrderSidebar } from '../ui/CargoOrderSidebar';
import { CargoRegistryTable } from '../ui/CargoRegistryTable';
import { CargoTransport } from '../ui/CargoTransport';

vi.mock('@log-company/plugin-process-governance/client', async () => ({
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/lib')),
  ...(await import('../../../../../../plugin-process-governance/src/client/shared/ui')),
  ...(await import(
    '../../../../../../plugin-process-governance/src/client/features/workspace-actions/model/openWorkspaceView'
  )),
}));

function fixture() {
  const navigateTo = vi.fn();
  const loadModel = vi.fn().mockResolvedValue({});
  const host = {
    context: { view: { navigation: { navigateTo } } },
    flowEngine: { loadModel },
  } as unknown as WorkspaceViewHost;
  const order: Order = {
    id: 32,
    client_id: 3,
    client: { id: 3, name: 'ИП Соловьёв' },
    createdAt: '2026-12-16T12:00:00Z',
    shipment_id: 123,
    status: 'transit',
    goods: [
      { name: 'Текстиль для дома', quantity: 58 },
      { name: 'Посуда', quantity: 9 },
    ],
    billed_rub: '274000',
    payments: [{ amount: '170000', number: 'ПП', company_id: 1, date: '2026-12-16' }],
  };
  const transport: CargoTransportInfo = {
    processNumber: 13,
    processCardNumber: 2,
    chineseClientName: 'СЕВЕР',
    status: 'in_work',
    invoiceNumber: 'INV-1652',
    applicationNumber: '24040',
    vehicles: [
      { id: '18', registration_number: 'Е 731 ТО 25', transport_type: 'road' },
      { id: '19', registration_number: 'М 582 РТ 25', transport_type: 'road' },
    ],
  };
  return { host, order, transport, navigateTo, loadModel };
}

function Content({ columns, dataSource }: TableProps<Order> & { model: TableBlockModel }) {
  return <Table rowKey="id" columns={columns} dataSource={dataSource} pagination={false} />;
}

it('показывает названия и количество отдельно, по номеру открывает заказ, по строке — краткую информацию', async () => {
  const { order } = fixture();
  const table = { uid: 'registry' } as TableBlockModel;
  const toggle = vi.fn();
  const onOpen = vi.fn();
  const view = (goods: boolean) => (
    <CargoRegistryTable
      table={table}
      registry={{ toggle, isFree: false, transportLoading: false, current: undefined, transport: undefined }}
      canRead={(field) => field !== 'goods' || goods}
      onOpen={onOpen}
    >
      <Content
        model={table}
        dataSource={[order]}
        columns={[
          { key: 'registrycolid', dataIndex: 'id', title: 'Номер заказа' },
          { key: 'registrycolgoods', dataIndex: 'goods', title: 'Товары' },
          { key: 'registrycolquantity', dataIndex: 'goods', title: 'Количество, шт.' },
          { key: 'registrycolpayments', dataIndex: 'payments', title: 'К оплате, ₽' },
        ]}
      />
    </CargoRegistryTable>
  );
  const { rerender } = render(view(true));
  const cells = screen.getAllByRole('cell');
  expect(cells[1].textContent).toBe('Текстиль для дома, Посуда');
  expect(cells[2].textContent).toBe('67');
  expect(cells[3]).toHaveTextContent('104 000,00');
  expect(cells[3].style.textAlign).toEqual(cells[1].style.textAlign);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'КГ-32' }));
  expect(onOpen).toHaveBeenCalledWith(order.id);
  expect(toggle).not.toHaveBeenCalled();
  await user.click(cells[1]);
  expect(toggle).toHaveBeenCalledWith(order);
  expect(onOpen).toHaveBeenCalledTimes(1);
  rerender(view(false));
  expect(screen.queryByText('67')).toBeNull();
  expect(screen.queryByText(/Текстиль/)).toBeNull();
});

it('оставляет свободное место между колонками заданной ширины и закреплённой справа колонкой', () => {
  const { order } = fixture();
  const table = { uid: 'registry' } as TableBlockModel;
  const toggle = vi.fn();
  const view = (width: number) => (
    <CargoRegistryTable
      table={table}
      registry={{ toggle, isFree: true, transportLoading: false, current: undefined, transport: undefined }}
      canRead={() => true}
      onOpen={vi.fn()}
    >
      <Content
        model={table}
        dataSource={[order]}
        columns={[
          { key: 'id', dataIndex: 'id', title: 'Номер заказа', width },
          { key: 'shipment', dataIndex: 'shipment', title: 'Перевозка', width: 232 },
          { key: 'empty' },
          { key: 'client', dataIndex: 'client', title: 'Клиент', width: 120, fixed: 'right' },
        ]}
      />
    </CargoRegistryTable>
  );
  const { container, rerender } = render(view(148));
  const widths = () => Array.from(container.querySelectorAll('col'), (item) => item.style.width);
  expect(widths()).toEqual(['148px', '', '120px']);
  rerender(view(100));
  expect(widths()).toEqual(['100px', '', '120px']);
  const cells = screen.getAllByRole('cell');
  fireEvent.click(cells[1]);
  expect(toggle).not.toHaveBeenCalled();
  fireEvent.click(cells[2]);
  expect(toggle).toHaveBeenCalledWith(order);
});

it('переходит из ячейки к процессу, общей ДТ и каждому её ТС без выбора строки', async () => {
  const { host, order, transport, navigateTo } = fixture();
  const select = vi.fn();
  render(
    <div onClick={select}>
      <CargoTransport host={host} order={order} transport={transport} />
    </div>,
  );
  expect(screen.queryByText(/ТС №|№123/)).toBeNull();
  const user = userEvent.setup();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Процесс №13' })).toHaveFocus();
  await user.keyboard('{Enter}');
  for (const name of ['Карточка №2', 'Е 731 ТО 25', 'М 582 РТ 25']) {
    await user.click(screen.getByRole('button', { name }));
  }
  expect(navigateTo.mock.calls.map(([params]) => params.filterByTk)).toEqual(['18:0', '18:123', '18:123', '19:123']);
  expect(select).not.toHaveBeenCalled();
});

it('показывает все товары, процесс, ТС и карточку по порядку, без даты и повторов данных ДТ', async () => {
  const { host, order, transport, navigateTo } = fixture();
  const callbacks = {
    canRead: () => true,
    onClose: vi.fn(),
    onOpen: vi.fn(),
    onLink: vi.fn(),
    onCreateProcess: vi.fn(),
  };
  const { rerender } = render(<CargoOrderSidebar host={host} order={order} transport={transport} {...callbacks} />);
  const panel = screen.getByRole('complementary', { name: 'Заказ КГ-32' });
  for (const text of [
    'Текстиль для дома',
    'Посуда',
    'ИП Соловьёв',
    'В пути',
    '58 шт.',
    '9 шт.',
    '274 000,00 ₽',
    '170 000,00 ₽',
    '104 000,00 ₽',
  ]) {
    expect(panel).toHaveTextContent(text);
  }
  expect(screen.queryByText(/Документы|Создать процесс|Привязать к карточке ДТ/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Карточка №2 · СЕВЕР' }));
  fireEvent.click(screen.getByRole('button', { name: 'М 582 РТ 25' }));
  await waitFor(() => expect(navigateTo).toHaveBeenCalledTimes(2));
  expect(navigateTo.mock.calls.map(([params]) => params.filterByTk)).toEqual(['18:123', '19:123']);
  rerender(
    <CargoOrderSidebar
      host={host}
      order={order}
      transport={{ ...transport, declarationNumber: '123/2026' }}
      {...callbacks}
    />,
  );
  expect(panel.textContent).toMatch(/Процесс №13.*ТС.*Е 731 ТО 25.*М 582 РТ 25.*Карточка №2 · СЕВЕР/);
  expect(panel).not.toHaveTextContent(/16.12.2026|123\/2026|В работе|Инвойс|ЗВ · 24040/);
  expect(screen.queryByText('ЗВ · 24040')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Открыть заказ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть краткую карточку заказа' }));
  expect(callbacks.onOpen).toHaveBeenCalledOnce();
  expect(callbacks.onClose).toHaveBeenCalledOnce();
});

it('предлагает доступные действия только свободному заказу и не показывает оплату без данных', () => {
  const { host, order } = fixture();
  const free = { ...order, shipment_id: null, payments: undefined };
  const actions = { onLink: vi.fn(), onCreateProcess: vi.fn() };
  const base = { host, canRead: () => true, order: free, onOpen: vi.fn(), onClose: vi.fn() };
  const { rerender } = render(<CargoOrderSidebar {...base} {...actions} />);
  expect(screen.queryByText(/Оплачен|К оплате|Поступило/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Привязать к карточке ДТ/ }));
  fireEvent.click(screen.getByRole('button', { name: /Создать процесс/ }));
  expect(actions.onLink).toHaveBeenCalledOnce();
  expect(actions.onCreateProcess).toHaveBeenCalledOnce();
  rerender(<CargoOrderSidebar {...base} />);
  expect(screen.queryByText(/Создать процесс|Привязать к карточке ДТ/)).toBeNull();
  rerender(<CargoOrderSidebar {...base} {...actions} order={{ ...free, shipment_id: undefined }} />);
  expect(screen.queryByText(/Без карточки ДТ|Создать процесс|Привязать к карточке ДТ/)).toBeNull();
});

it('скрывает закрытые поля заказа, даже если они остались в данных таблицы', () => {
  const { host, order, transport } = fixture();
  render(
    <CargoOrderSidebar
      host={host}
      order={order}
      transport={transport}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      canRead={(field) => field === 'billed_rub'}
    />,
  );
  const panel = screen.getByRole('complementary');
  expect(panel).toHaveTextContent('274 000,00 ₽');
  expect(panel).not.toHaveTextContent(/Соловьёв|В пути|Посуда|Процесс|СЕВЕР|ТС по карточке|Поступило|К оплате/);
});

it('различает загрузку, недоступную ДТ и доступную карточку без ТС', async () => {
  const { host, order, navigateTo } = fixture();
  const { rerender } = render(<CargoTransport host={host} order={order} transportLoading />);
  expect(screen.queryByText(/недоступна/)).toBeNull();
  rerender(<CargoTransport host={host} order={order} />);
  expect(screen.getByText('Карточка ДТ недоступна')).toBeVisible();
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<CargoTransport host={host} order={order} transport={{ vehicles: [] }} />);
  expect(screen.getByText('Без привязки к ТС')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Карточка ДТ' }));
  await waitFor(() =>
    expect(navigateTo).toHaveBeenCalledWith(
      expect.objectContaining({ viewUid: 'lcwsshippagepopup', filterByTk: '123', sourceId: undefined }),
    ),
  );
});

it('позволяет повторить переход при ошибке CRM', async () => {
  const { host, order, transport, navigateTo, loadModel } = fixture();
  loadModel.mockRejectedValueOnce(new Error('offline'));
  render(
    <App>
      <CargoTransport host={host} order={order} transport={transport} />
    </App>,
  );
  const card = screen.getByRole('button', { name: 'Карточка №2' });
  fireEvent.click(card);
  expect(await screen.findByText('Не удалось открыть карточку ДТ')).toBeVisible();
  fireEvent.click(card);
  await waitFor(() => expect(navigateTo).toHaveBeenCalledOnce());
});
