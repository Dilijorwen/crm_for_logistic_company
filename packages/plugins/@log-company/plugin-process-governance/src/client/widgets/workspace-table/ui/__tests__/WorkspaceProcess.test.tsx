/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DATA_SOURCE_DIRTY_EVENT, FlowEngine, FlowModel } from '@nocobase/flow-engine';
import type { TableBlockModel } from '@nocobase/client';
import { it, expect, vi } from 'vitest';
import dayjs from 'dayjs';
import { Table, type TableProps } from 'antd';
import type { WorkspaceRow } from '../../../../../shared/workspace';
import { WorkspaceSharedShipmentBadge } from '../../../../features/workspace-actions';
import { WorkspaceCargoProvider, type CargoWorkspaceProps } from '../../../../shared/ui';
import { WorkspaceTableProjection } from '../WorkspaceTableProjection';
import { WorkspaceTableContext } from '../../model/WorkspaceTableContext';
import { workspaceGroups } from '../../model/workspaceGroups';
import { TripCell } from '../WorkspaceTrip';
import { WorkspaceRunHeader } from '../WorkspaceRunHeader';
import { WorkspaceRunSidebar } from '../WorkspaceRunSidebar';

vi.mock('../../../../features/workspace-actions/ui/WorkspaceShipmentDetachButton', () => ({
  WorkspaceShipmentDetachButton: () => <button>Отвязать</button>,
}));

vi.mock('../../../../features/scoped-native-block', () => ({
  ScopedNativeBlock: ({ templateUid }: { templateUid: string }) => <div>{templateUid}</div>,
}));

function fixture() {
  const vehicles = [
    { id: '990', run_number: 48, registration_number: 'М 582 РТ25', shipmentIds: ['108'], sourceIds: ['910'] },
    { id: '910', run_number: 46, registration_number: 'А 317 КМ125', shipmentIds: ['102'], sourceIds: [] },
    { id: '900', run_number: 45, registration_number: 'М 800 СВ25', shipmentIds: ['102'], sourceIds: [] },
  ];
  const trip = { number: 12, runIds: vehicles.map((v) => v.id), shipmentCount: 2, vehicles };
  const meta = { shipmentCount: 2, runTotals: {}, shipmentRuns: {}, trips: [trip] };
  const rows = vehicles.map((v) => ({
    ...v,
    id: v.id + ':' + v.shipmentIds[0],
    shipment_number: v.id === '990' ? 8 : 2,
    chinese_client_name: v.id === '990' ? 'Бета' : 'Альфа',
    departure_city_name: 'Харбин',
    manager_name: 'Олег Денисов',
    manager_names: 'Анна Волкова, Пётр Иванов',
    declarant_name: 'Илья Миронов',
    declarant_names: null,
  }));
  const selectRun = vi.fn();
  const navigateTo = vi.fn();
  const list = vi.fn(async () => ({ data: { data: rows, meta: { workspace: meta } } }));
  const engine = new FlowEngine();
  vi.spyOn(engine, 'loadModel').mockResolvedValue(engine.createModel({ use: FlowModel }));
  const table = {
    context: {
      api: { resource: () => ({ list }) },
      aclCheck: async () => false,
      view: { navigation: { navigateTo } },
      getWorkspaceShipmentRuns: (id: string) => vehicles.filter((vehicle) => vehicle.shipmentIds.includes(id)),
      selectWorkspaceRun: selectRun,
    },
    resource: { getRequestParameter: () => 'recent' },
    flowEngine: engine,
  } as unknown as TableBlockModel;
  const groups = workspaceGroups(rows, meta);
  const value = { table, selectRun, groups };
  return { value, trip, selectRun, navigateTo, list };
}

function NativeContent({ columns, dataSource }: TableProps<WorkspaceRow> & { model: TableBlockModel }) {
  return (
    <Table
      rowKey="id"
      pagination={false}
      columns={columns}
      dataSource={dataSource}
      rowSelection={{
        hideSelectAll: true,
        columnTitle: 'Колонки',
        onCell: () => ({ colSpan: 0 }),
        renderCell: () => null,
      }}
    />
  );
}

function renderProcesses(hiddenRunId?: string) {
  const { value, selectRun, navigateTo } = fixture();
  value.groups = value.groups.filter((group) => group.id !== hiddenRunId);
  const { table, groups } = value;
  const native = (
    <NativeContent
      model={table}
      dataSource={groups.map((group) => group.row)}
      columns={[
        {
          dataIndex: 'shipment_number',
          title: 'Карточка ДТ',
          render: (value, row) => {
            const [runId, shipmentId] = row.id.split(':');
            return (
              <>
                <span>№{value}</span>
                <WorkspaceSharedShipmentBadge host={table} runId={runId} shipmentId={shipmentId} />
              </>
            );
          },
        },
        { dataIndex: 'chinese_client_name', title: 'Клиент' },
      ]}
    />
  );
  const renderTable = () => (
    <WorkspaceTableContext.Provider value={{ ...value }}>
      <WorkspaceTableProjection table={table} native={native} />
    </WorkspaceTableContext.Provider>
  );
  const page = render(renderTable());
  return { page, renderTable, selectRun, navigateTo, value };
}

it('показывает все ТС при открытии и сворачивает целый процесс в одну строку без действий над ДТ', () => {
  const { page, renderTable, selectRun, navigateTo } = renderProcesses();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText('3 ТС')).toBeNull();
  expect(screen.queryByText('2 карточки ДТ')).toBeNull();
  expect(screen.getAllByRole('group', { name: /Выбрать ТС/ })).toHaveLength(3);
  expect(screen.queryByRole('button', { name: /Свернуть ТС/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть процесс №12' }));
  expect(screen.getAllByRole('row')).toHaveLength(2);
  const width = screen
    .getAllByRole('cell')
    .reduce((total, cell) => total + Number(cell.getAttribute('colspan') ?? 1), 0);
  expect(width).toBe(screen.getAllByRole('columnheader').length);
  expect(screen.queryByText('Отвязать')).toBeNull();
  expect(screen.queryByText('Альфа')).toBeNull();
  expect(screen.queryByText('3 ТС')).toBeNull();
  expect(screen.queryByText('2 карточки ДТ')).toBeNull();
  expect(screen.queryByText('1 общая')).toBeNull();
  for (const plate of ['М 582 РТ25', 'М 800 СВ25', 'А 317 КМ125']) expect(screen.getByText(plate)).toBeVisible();
  expect(selectRun).not.toHaveBeenCalled();
  expect(navigateTo).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Развернуть процесс №12' }));
  expect(screen.getAllByText('Альфа')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть процесс №12' }));
  page.unmount();
  render(renderTable());
  expect(screen.getByRole('button', { name: 'Свернуть процесс №12' })).toHaveAttribute('aria-expanded', 'true');
});

it.each([
  [true, false],
  [false, true],
  [true, true],
  [false, false],
])('сохраняет ширину пустой и свёрнутой строки при скрытых колонках (%s, %s)', (hideNumber, hideClient) => {
  const { value } = fixture();
  const { table, groups } = value;
  groups[0].shipments = [];
  groups[0].row = { ...groups[0].row, id: '990:0' };
  const native = (
    <NativeContent
      model={table}
      dataSource={groups.map((group) => group.row)}
      columns={[
        { title: 'Карточка', dataIndex: 'shipment_number', hidden: hideNumber },
        { title: 'Клиент', dataIndex: 'chinese_client_name', hidden: hideClient },
      ]}
    />
  );
  render(
    <WorkspaceTableContext.Provider value={value}>
      <WorkspaceTableProjection table={table} native={native} />
    </WorkspaceTableContext.Provider>,
  );
  const checkWidth = () => {
    const row = screen.getAllByRole('row')[1];
    const cells = within(row).getAllByRole('cell');
    expect(cells.reduce((sum, cell) => sum + Number(cell.getAttribute('colspan') ?? 1), 0)).toEqual(
      screen.getAllByRole('columnheader').length,
    );
  };
  expect(screen.getByText('Карточек ДТ пока нет')).toBeVisible();
  checkWidth();
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть процесс №12' }));
  checkWidth();
});

it('показывает один заказ у двух ТС и из панели открывает редактор на выбранном ТС и карточке', async () => {
  const { value, navigateTo } = fixture();
  const { table, groups } = value;
  const open = vi.fn();
  function Orders({ render }: CargoWorkspaceProps) {
    return (
      <>
        {render({
          loading: false,
          byShipment: new Map([['102', [{ id: '51', label: 'КГ-51 — Заказчик', status: 'В пути' }]]]),
          open,
        })}
      </>
    );
  }
  Object.assign(table.context, { app: { getComponent: () => Orders } });
  function TableWithPanel() {
    const [selected, setSelected] = React.useState<{
      id?: string;
      target?: string;
      view?: 'process' | 'cargo' | 'vehicle';
    }>({});
    const native = (
      <NativeContent
        model={table}
        dataSource={groups.map((group) => group.row)}
        columns={[
          { dataIndex: 'shipment_number', title: 'Карточка ДТ' },
          { key: 'workspace-cargo', title: 'Карго' },
        ]}
      />
    );
    return (
      <WorkspaceTableContext.Provider
        value={{
          ...value,
          selectedRunId: selected.id,
          selectedView: selected.view,
          overviewRequest: selected.target ? { target: selected.target } : undefined,
          selectRun: (id, view, target) => setSelected({ id, view, target }),
        }}
      >
        <WorkspaceCargoProvider host={table} shipmentIds={['102', '108']}>
          <WorkspaceTableProjection native={native} table={table} />
          {selected.id && <WorkspaceRunSidebar />}
        </WorkspaceCargoProvider>
      </WorkspaceTableContext.Provider>
    );
  }
  render(<TableWithPanel />);
  expect(screen.getAllByRole('columnheader', { name: 'Карго' })).toHaveLength(1);
  const buttons = (expanded: boolean) =>
    screen.getAllByRole('button', { name: 'Заказы карго · КГ-51 — Заказчик', expanded });
  expect(buttons(false)).toHaveLength(2);
  fireEvent.click(buttons(false)[1]);
  expect(document.querySelectorAll('td.lc-workspace-vehicle[data-lc-trace="card"]')).toHaveLength(2);
  fireEvent.click(buttons(true)[1]);
  expect(screen.queryByRole('complementary', { name: 'Заказы карго' })).toBeNull();
  fireEvent.click(buttons(false)[1]);
  const panel = within(screen.getByRole('complementary', { name: 'Заказы карго' }));
  expect(panel.getByText('Альфа')).toBeVisible();
  expect(panel.getByText('В пути')).toBeVisible();
  fireEvent.click(panel.getByRole('button', { name: 'КГ-51 — Заказчик' }));
  expect(open).toHaveBeenCalledWith('51');
  expect(navigateTo).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole('button', { name: 'Редактировать процесс' }));
  await waitFor(() =>
    expect(navigateTo).toHaveBeenCalledWith(expect.objectContaining({ filterByTk: '900:102', tabUid: 'lcwsruntab' })),
  );
});

it('открывает именно карточку с сегодняшним сроком и скрывает часы в остальные дни', async () => {
  const { value, page, renderTable, navigateTo } = renderProcesses();
  const row = value.groups[1].shipments[0];
  row.additional_check_response_deadline = dayjs().add(1, 'day').format('YYYY-MM-DD');
  row.additional_check_response_deadline_60_days = dayjs().format('YYYY-MM-DD');
  page.rerender(renderTable());
  fireEvent.click(screen.getByRole('button', { name: /Срок ответа сегодня.*60 дней/ }));
  await waitFor(() =>
    expect(navigateTo).toHaveBeenCalledWith(expect.objectContaining({ filterByTk: '910:102', tabUid: 'lcwsruntab' })),
  );
  row.additional_check_response_deadline_60_days = null;
  page.rerender(renderTable());
  expect(screen.queryByRole('button', { name: /Срок ответа сегодня/ })).toBeNull();
});

it('при нажатии на реэкспорт выделяет только пару ТС и их строки, без перехода к третьему ТС по общей ДТ', () => {
  const { selectRun } = renderProcesses();
  const source = screen.getByRole('button', { name: 'Реэкспорт из ТС А 317 КМ125' });
  fireEvent.click(source);
  expect(source).toHaveAttribute('aria-pressed', 'true');
  const vehicles = document.querySelectorAll('td.lc-workspace-vehicle[data-lc-trace="reexport"]');
  expect(vehicles).toHaveLength(2);
  expect(vehicles[0]).toHaveTextContent('М 582 РТ25');
  expect(vehicles[1]).toHaveTextContent('А 317 КМ125');
  expect(screen.getAllByText('Альфа')[1].closest('td')).not.toHaveAttribute('data-lc-trace');
  expect(selectRun).not.toHaveBeenCalled();
  fireEvent.click(source);
  expect(document.querySelectorAll('[data-lc-trace]')).toHaveLength(0);
  fireEvent.click(source);
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть процесс №12' }));
  expect(screen.queryByText(/Реэкспорт/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Развернуть процесс №12' }));
  expect(document.querySelectorAll('[data-lc-trace]')).toHaveLength(0);
});

it('показывает источник реэкспорта сбоку, если строка скрыта фильтром', () => {
  const { selectRun } = renderProcesses('910');
  fireEvent.click(screen.getByRole('button', { name: 'Реэкспорт из ТС А 317 КМ125' }));
  expect(selectRun).toHaveBeenCalledWith('990', 'vehicle', '910');
});

it('закрепляет карточку кликом или клавиатурой, снимает повторным нажатием и Escape', () => {
  const { selectRun, navigateTo } = renderProcesses();
  const cell = screen.getAllByText('Альфа')[0];
  const number = screen.getAllByText('№2')[0].closest('td');
  if (!number) throw new Error('В таблице нет ячейки с номером карточки');
  fireEvent.click(cell);
  fireEvent.mouseLeave(cell);
  expect(document.querySelectorAll('td.lc-workspace-vehicle[data-lc-trace="card"]')).toHaveLength(2);
  expect(number).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByText('Бета').closest('td')).not.toHaveAttribute('data-lc-trace');
  fireEvent.click(screen.getAllByText('Альфа')[1]);
  expect(document.querySelectorAll('[data-lc-trace]')).toHaveLength(0);
  fireEvent.keyDown(number, { key: 'Enter' });
  expect(number).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(number, { key: 'Escape' });
  expect(number).toHaveAttribute('aria-selected', 'false');
  expect(selectRun).not.toHaveBeenCalled();
  expect(navigateTo).not.toHaveBeenCalled();
});

it('подсвечивает все вхождения общей карточки и их ТС при наведении на любую ячейку карточки', () => {
  renderProcesses();
  const cell = screen.getAllByText('Альфа')[1];
  fireEvent.mouseEnter(cell);
  expect(document.querySelectorAll('tr[data-lc-peer]')).toHaveLength(2);
  expect(document.querySelectorAll('td[data-lc-peer]')).toHaveLength(2);
  expect(screen.getByText('Бета').closest('tr')).not.toHaveAttribute('data-lc-peer');
  fireEvent.mouseLeave(cell);
  expect(document.querySelectorAll('[data-lc-peer]')).toHaveLength(0);
});

it('подсвечивает только прямую связь и переходит к той же карточке без редактора', () => {
  const { selectRun, navigateTo } = renderProcesses();
  const peer = screen.getByRole('button', { name: 'Ещё в М 800 СВ25' });
  const dest = screen.getByRole('button', { name: 'Ещё в А 317 КМ125' }).closest('tr');
  if (!dest) throw new Error('Нет связанной строки');
  const scroll = vi.fn();
  dest.scrollIntoView = scroll;
  expect(screen.queryByRole('button', { name: 'Ещё в М 582 РТ25' })).toBeNull();
  fireEvent.mouseEnter(peer);
  expect(dest).toHaveAttribute('data-lc-peer');
  expect(peer.closest('tr')).toHaveAttribute('data-lc-peer');
  expect(screen.getByText('Бета').closest('tr')).not.toHaveAttribute('data-lc-peer');
  fireEvent.mouseLeave(peer);
  expect(dest).not.toHaveAttribute('data-lc-peer');
  fireEvent.click(peer);
  expect(scroll).toHaveBeenCalledOnce();
  expect(navigateTo).not.toHaveBeenCalled();
  expect(selectRun).not.toHaveBeenCalled();
});

it('сохраняет подсветку клавиатурного фокуса после наведения на встречную ссылку', () => {
  renderProcesses();
  const first = screen.getByRole('button', { name: 'Ещё в М 800 СВ25' });
  const second = screen.getByRole('button', { name: 'Ещё в А 317 КМ125' });
  act(() => first.focus());
  fireEvent.mouseEnter(second);
  fireEvent.mouseLeave(second);
  expect(first.closest('tr')).toHaveAttribute('data-lc-peer');
  expect(second.closest('tr')).toHaveAttribute('data-lc-peer');
  expect(document.querySelectorAll('td[data-lc-peer]')).toHaveLength(2);
  act(() => first.blur());
  expect(document.querySelectorAll('[data-lc-peer]')).toHaveLength(0);
});

it('показывает краткую карточку процесса, когда связанное ТС скрыто фильтром', () => {
  const { selectRun, navigateTo } = renderProcesses('900');
  fireEvent.click(screen.getByRole('button', { name: 'Ещё в М 800 СВ25' }));
  expect(selectRun).toHaveBeenCalledWith('910', '900');
  expect(navigateTo).not.toHaveBeenCalled();
});

function SidebarFixture({ value }: { value: ReturnType<typeof fixture>['value'] }) {
  const [overviewRequest, setRequest] = React.useState<{ target: string }>();
  value.table.context.selectWorkspaceRun = (_id: string, target: string) => setRequest({ target });
  const selectRun = (_id?: string, _view?: string, target?: string) => setRequest(target ? { target } : undefined);
  return (
    <WorkspaceTableContext.Provider value={{ ...value, selectRun, selectedRunId: '910', overviewRequest }}>
      <WorkspaceSharedShipmentBadge host={value.table} runId="910" shipmentId="102" />
      <WorkspaceRunSidebar />
    </WorkspaceTableContext.Provider>
  );
}

it('переходит из истории к краткой карточке скрытого фильтром ТС по ссылке', async () => {
  const { value, list } = fixture();
  value.groups = value.groups.slice(0, 2);
  render(<SidebarFixture value={value} />);
  const panel = within(screen.getByRole('complementary'));
  await panel.findByText('Реэкспорт из ТС А 317 КМ125');
  for (let attempt = 0; attempt < 2; attempt++) {
    fireEvent.click(panel.getByRole('tab', { name: 'История' }));
    expect(panel.getByRole('tab', { name: 'История' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Ещё в М 800 СВ25' }));
    expect(panel.queryByRole('tab')).toBeNull();
    expect(panel.getByText(/Альфа/)).toBeVisible();
    expect(panel.queryByText(/Бета/)).toBeNull();
    expect(panel.getByText('Карточки ДТ · 1')).toBeVisible();
    expect(panel.queryByText('М 800 СВ25')).toBeNull();
    expect(panel.getByText('А 317 КМ125')).toBeVisible();
    fireEvent.click(panel.getByRole('button', { name: 'Процесс №12' }));
    expect(panel.getByRole('tab', { name: 'Состав' })).toHaveAttribute('aria-selected', 'true');
  }
  expect(list).toHaveBeenCalledOnce();
});

it('открывает краткие карточки по фону, а редактор по номеру процесса и госномеру', async () => {
  const { value, trip, selectRun, navigateTo } = fixture();
  render(
    <WorkspaceTableContext.Provider value={value}>
      <TripCell trip={trip} folded={false} toggle={vi.fn()} />
      <WorkspaceRunHeader group={value.groups[1]} />
    </WorkspaceTableContext.Provider>,
  );
  expect(screen.queryByText(/Харбин|Олег Денисов|Илья Миронов|ТС №/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Краткая информация · Процесс №12' }));
  expect(selectRun).toHaveBeenCalledWith('990');
  expect(navigateTo).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('group', { name: 'Выбрать ТС А 317 КМ125' }));
  expect(selectRun).toHaveBeenLastCalledWith('910', 'vehicle');
  expect(navigateTo).not.toHaveBeenCalled();
  for (const name of ['Процесс №12', 'А 317 КМ125']) fireEvent.click(screen.getByText(name));
  await waitFor(() => expect(navigateTo).toHaveBeenCalledTimes(2));
  expect(navigateTo.mock.calls.map(([args]) => args.filterByTk)).toEqual(['990:0', '910:102']);
  expect(selectRun).toHaveBeenCalledTimes(2);
});

it('обновляет открытую краткую карточку после быстрой правки и сохраняет выбранное ТС', async () => {
  const { value, list } = fixture();
  render(
    <WorkspaceTableContext.Provider value={{ ...value, selectedRunId: '990', selectedView: 'vehicle' }}>
      <WorkspaceRunSidebar />
    </WorkspaceTableContext.Provider>,
  );
  const panel = within(screen.getByRole('complementary'));
  expect(await panel.findByText(/Бета/)).toBeVisible();
  expect(panel.queryByText('М 582 РТ25')).toBeNull();
  expect(panel.queryByText(/Альфа/)).toBeNull();
  const response = await list.mock.results[0].value;
  list.mockResolvedValueOnce({
    data: {
      ...response.data,
      data: [{ ...response.data.data[0], chinese_client_name: 'Гамма' }, ...response.data.data.slice(1)],
    },
  });
  const dirty = (name: string) =>
    act(() => {
      value.table.flowEngine.emitter.emit(DATA_SOURCE_DIRTY_EVENT, { dataSourceKey: 'main', resourceNames: [name] });
    });
  dirty('users');
  expect(list).toHaveBeenCalledOnce();
  dirty('logistics_work_items');
  expect(await panel.findByText(/Гамма/)).toBeVisible();
  expect(panel.queryByText(/Альфа/)).toBeNull();
  expect(panel.queryByText(/Бета/)).toBeNull();
});

it('сохраняет пустые поля в краткой карточке ТС и скрывает отсутствующие в ответе поля', async () => {
  const { value, list } = fixture();
  const response = await list();
  Object.assign(response.data.data[0], {
    invoice_number: null,
    application_number: ' ',
    declaration_number: null,
    invoice_value: null,
    customs_payments_amount: null,
  });
  list.mockResolvedValue(response);
  render(<SidebarFixture value={value} />);
  const panel = within(screen.getByRole('complementary'));
  await panel.findByText(/Бета/);
  // Only one of the two cards has permission to show these fields.
  expect(panel.getByText('Инвойс · —')).toBeVisible();
  expect(panel.getByText('ЗВ · —')).toBeVisible();
  expect(panel.queryByText(/^ДТ ·/)).toBeNull();
  expect(panel.getByText('Стоимость по инвойсу · —')).toBeVisible();
  expect(panel.getByText('Таможенные платежи · —')).toBeVisible();
  fireEvent.click(panel.getByRole('button', { name: 'Краткая карточка ТС · М 582 РТ25' }));
  expect(panel.getByText('ЗВ · —')).toBeVisible();
  expect(panel.getByText('Стоимость по инвойсу · —')).toBeVisible();
  expect(panel.getByText('Таможенные платежи · —')).toBeVisible();
  expect(panel.queryByText('М 582 РТ25')).toBeNull();
});

it('показывает в составе все доступные ТС и карточки без повторов и открывает выбранное ТС в редакторе', async () => {
  const { value, list, navigateTo } = fixture();
  const response = await list();
  list.mockClear();
  Object.assign(response.data.meta.workspace.trips[0], { cardNumbers: { '102': 1, '108': 2 } });
  response.data.data.forEach((row) =>
    Object.assign(row, {
      transport_type: 'road',
      invoice_number: 'INV-2',
      invoice_value: row.id.startsWith('990:') ? '685263.41' : 0,
      customs_payments_amount: row.id.startsWith('990:') ? 2377.07 : '0.00',
      declaration_number: row.id.startsWith('990:') ? ' ' : 'ДЕКЛАРАЦИЯ',
      application_number: row.id.startsWith('990:') ? '112' : '111',
    }),
  );
  list.mockResolvedValue(response);
  value.groups = [value.groups[1]];
  render(<SidebarFixture value={value} />);
  const panel = within(screen.getByRole('complementary'));
  expect(await panel.findByText('Реэкспорт из ТС А 317 КМ125')).toBeVisible();
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({
      workspaceProcessRunId: '910',
      fields: expect.arrayContaining([
        'registration_number',
        'departure_city_name',
        'manager_name',
        'manager_names',
        'declarant_name',
        'declarant_names',
        'declaration_number',
        'application_number',
        'invoice_value',
        'customs_payments_amount',
      ]),
    }),
  );
  expect(panel.getByText('3 ТС · 2 карточки ДТ')).toBeVisible();
  expect(panel.getAllByText(/Альфа/)).toHaveLength(1);
  expect(panel.getByText('Карточка №1 · Альфа')).toBeVisible();
  expect(panel.getByText('Карточка №2 · Бета')).toBeVisible();
  expect(panel.queryByText(/ТС №/)).toBeNull();
  expect(panel.getByText('Общая')).toBeVisible();
  expect(panel.getByText('ДТ · ДЕКЛАРАЦИЯ')).toBeVisible();
  expect(panel.getByText('ЗВ · 112')).toBeVisible();
  expect(panel.getByText('Стоимость по инвойсу · 685 263,41')).toBeVisible();
  expect(panel.getByText('Таможенные платежи · 2 377,07 ₽')).toBeVisible();
  expect(panel.getByText('Стоимость по инвойсу · 0,00')).toBeVisible();
  expect(panel.getByText('Таможенные платежи · 0,00 ₽')).toBeVisible();
  expect(panel.queryByText(/ЗВ · 111/)).toBeNull();
  fireEvent.click(panel.getByRole('button', { name: 'Краткая карточка ТС · М 582 РТ25' }));
  expect(panel.queryByText(/Альфа/)).toBeNull();
  expect(panel.getByText(/Бета/)).toBeVisible();
  expect(panel.getByText('Автомобильная перевозка')).toBeVisible();
  expect(screen.getByRole('complementary')).toHaveTextContent('Менеджер · Олег Денисов');
  expect(screen.getByRole('complementary')).toHaveTextContent('Дополнительный менеджер · Анна Волкова, Пётр Иванов');
  expect(screen.getByRole('complementary')).toHaveTextContent('Декларант · Илья Миронов');
  expect(panel.queryByText(/Дополнительный декларант/)).toBeNull();
  expect(screen.getByRole('complementary')).toHaveTextContent('Город отправления · Харбин');
  expect(panel.queryByText('М 582 РТ25')).toBeNull();
  expect(panel.queryByRole('link')).toBeNull();
  expect(navigateTo).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole('button', { name: 'Редактировать процесс' }));
  await waitFor(() => expect(navigateTo).toHaveBeenCalledOnce());
  expect(navigateTo.mock.calls[0][0].filterByTk).toBe('990:0');
});
