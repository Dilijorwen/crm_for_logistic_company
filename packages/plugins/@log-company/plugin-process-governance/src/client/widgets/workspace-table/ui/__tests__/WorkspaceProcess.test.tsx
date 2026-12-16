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
import { DATA_SOURCE_DIRTY_EVENT, FlowEngine } from '@nocobase/flow-engine';
import type { TableBlockModel } from '@nocobase/client';
import { it, expect, vi } from 'vitest';
import { Table, type TableProps } from 'antd';
import type { WorkspaceRow } from '../../../../../shared/workspace';
import { workspaceRecordIds } from '../../../../shared/lib';
import { WorkspaceSharedShipmentBadge } from '../../../../features/workspace-actions';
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
    manager_names: 'Олег Денисов',
    declarant_names: 'Илья Миронов',
  }));
  const selectRun = vi.fn();
  const navigateTo = vi.fn();
  const list = vi.fn(async () => ({ data: { data: rows, meta: { workspace: meta } } }));
  const engine = new FlowEngine();
  vi.spyOn(engine, 'loadModel').mockResolvedValue({} as TableBlockModel);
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
        onCell: (row) => (workspaceRecordIds(row.id)?.shipmentId ? {} : { colSpan: 0 }),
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
    <WorkspaceTableContext.Provider value={value}>
      <WorkspaceTableProjection table={table} native={native} />
    </WorkspaceTableContext.Provider>
  );
  const page = render(renderTable());
  return { page, renderTable, selectRun, navigateTo, value };
}

it('показывает все ТС при открытии и сворачивает целый процесс в одну строку без действий над ДТ', () => {
  const { page, renderTable, selectRun, navigateTo } = renderProcesses();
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
  expect(screen.getByText('3 ТС')).toBeVisible();
  expect(screen.getByText('2 карточки ДТ')).toBeVisible();
  expect(screen.getByText('1 общая')).toBeVisible();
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

it('подсвечивает только прямую связь и переходит к той же карточке без редактора', () => {
  const { selectRun, navigateTo } = renderProcesses();
  const peer = screen.getByRole('button', { name: 'Ещё в ТС №45' });
  const dest = screen.getByRole('button', { name: 'Ещё в ТС №46' }).closest('tr');
  if (!dest) throw new Error('Нет связанной строки');
  const scroll = vi.fn();
  dest.scrollIntoView = scroll;
  expect(screen.queryByText('Ещё в ТС №48')).toBeNull();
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
  const first = screen.getByRole('button', { name: 'Ещё в ТС №45' });
  const second = screen.getByRole('button', { name: 'Ещё в ТС №46' });
  act(() => first.focus());
  fireEvent.mouseEnter(second);
  fireEvent.mouseLeave(second);
  expect(first.closest('tr')).toHaveAttribute('data-lc-peer');
  expect(second.closest('tr')).toHaveAttribute('data-lc-peer');
  expect(document.querySelectorAll('td[data-lc-peer]')).toHaveLength(1);
  act(() => first.blur());
  expect(document.querySelectorAll('[data-lc-peer]')).toHaveLength(0);
});

it('показывает краткую карточку процесса, когда связанное ТС скрыто фильтром', () => {
  const { selectRun, navigateTo } = renderProcesses('900');
  fireEvent.click(screen.getByRole('button', { name: 'Ещё в ТС №45' }));
  expect(selectRun).toHaveBeenCalledWith('910', '900');
  expect(navigateTo).not.toHaveBeenCalled();
});

it('возвращает открытое окно к составу и выбирает скрытое фильтром ТС по ссылке', async () => {
  const { value } = fixture();
  value.groups = value.groups.slice(0, 2);
  function FilteredTable() {
    const [overviewRequest, setRequest] = React.useState<{ target: string }>();
    value.table.context.selectWorkspaceRun = (_id: string, target: string) => setRequest({ target });
    return (
      <WorkspaceTableContext.Provider value={{ ...value, selectedRunId: '910', overviewRequest }}>
        <WorkspaceSharedShipmentBadge host={value.table} runId="910" shipmentId="102" />
        <WorkspaceRunSidebar />
      </WorkspaceTableContext.Provider>
    );
  }
  render(<FilteredTable />);
  const panel = within(screen.getByRole('complementary'));
  await panel.findByText('Реэкспорт из ТС №46');
  for (let attempt = 0; attempt < 2; attempt++) {
    fireEvent.click(panel.getByRole('button', { name: 'Карточки ДТ для ТС №48' }));
    expect(panel.queryByText(/Альфа/)).toBeNull();
    fireEvent.click(panel.getByRole('tab', { name: 'История' }));
    expect(panel.getByRole('tab', { name: 'История' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Ещё в ТС №45' }));
    expect(panel.getByRole('tab', { name: 'Состав' })).toHaveAttribute('aria-selected', 'true');
    expect(panel.getByText(/Альфа/)).toBeVisible();
    expect(panel.queryByText(/Бета/)).toBeNull();
    expect(panel.getByText('Карточки ДТ · ТС №45')).toBeVisible();
  }
});

it('различает переход по фону, номеру процесса, номеру ТС и госномеру', async () => {
  const { value, trip, selectRun, navigateTo } = fixture();
  render(
    <WorkspaceTableContext.Provider value={value}>
      <TripCell trip={trip} folded={false} toggle={vi.fn()} />
      <WorkspaceRunHeader group={value.groups[1]} />
    </WorkspaceTableContext.Provider>,
  );
  expect(screen.getByText('Город отправления · Харбин')).toBeVisible();
  expect(screen.getByText('Менеджер · Олег Денисов')).toBeVisible();
  expect(screen.getByText('Декларант · Илья Миронов')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Краткая информация · Процесс №12' }));
  expect(selectRun).toHaveBeenCalledWith('990');
  expect(navigateTo).not.toHaveBeenCalled();
  for (const name of ['Процесс №12', 'ТС №46', 'А 317 КМ125', 'Реэкспорт в ТС №48'])
    fireEvent.click(screen.getByText(name));
  await waitFor(() => expect(navigateTo).toHaveBeenCalledTimes(4));
  expect(navigateTo.mock.calls.map(([args]) => args.filterByTk)).toEqual(['990:0', '910:102', '910:102', '990:0']);
  expect(selectRun).toHaveBeenCalledTimes(1);
});

it('обновляет открытую краткую карточку после быстрой правки и сохраняет выбранное ТС', async () => {
  const { value, list } = fixture();
  render(
    <WorkspaceTableContext.Provider value={{ ...value, selectedRunId: '910' }}>
      <WorkspaceRunSidebar />
    </WorkspaceTableContext.Provider>,
  );
  const panel = within(screen.getByRole('complementary'));
  fireEvent.click(await panel.findByRole('button', { name: 'Карточки ДТ для ТС №48' }));
  expect(panel.getByText(/Бета/)).toBeVisible();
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

it('получает процесс независимо от фильтра таблицы, убирает повторы и фильтрует по ТС', async () => {
  const { value, list, navigateTo } = fixture();
  render(
    <WorkspaceTableContext.Provider value={{ ...value, groups: [value.groups[1]], selectedRunId: '910' }}>
      <WorkspaceRunSidebar />
    </WorkspaceTableContext.Provider>,
  );
  const panel = within(screen.getByRole('complementary'));
  expect(await panel.findByText('Реэкспорт из ТС №46')).toBeVisible();
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ workspaceProcessRunId: '910' }));
  expect(panel.getAllByText(/Альфа/)).toHaveLength(1);
  fireEvent.click(panel.getByRole('button', { name: 'Карточки ДТ для ТС №48' }));
  expect(panel.queryByText(/Альфа/)).toBeNull();
  expect(panel.getByText(/Бета/)).toBeVisible();
  fireEvent.click(panel.getByText('Показать все'));
  expect(panel.getByText(/Карточка №2 · Альфа/)).toBeVisible();
  expect(panel.queryByRole('link')).toBeNull();
  expect(navigateTo).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole('button', { name: 'Редактировать процесс' }));
  await waitFor(() => expect(navigateTo).toHaveBeenCalledOnce());
});
