/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { APIClient, TableBlockModel } from '@nocobase/client';
import { FlowEngine, MultiRecordResource, SingleRecordResource } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';
import { requireModel } from '../../../../shared/lib/__tests__/workspaceFixtures';
import type { TableColumnsType } from 'antd';
import type { WorkspaceRow } from '../../../../../shared/workspace';
import { WorkspaceTableContext } from '../../model/WorkspaceTableContext';
import { workspaceGroups } from '../../model/workspaceGroups';
import { WorkspaceTableProjection } from '../WorkspaceTableProjection';
import { WorkspaceVehicleSort } from '../WorkspaceTrip';
import { WorkspaceRunSidebar } from '../WorkspaceRunSidebar';
import { LogisticsWorkspaceTableBlockModel } from '../WorkspaceTableBlockModel';
import { WorkspaceSummaryApi } from '../../api/WorkspaceSummaryApi';
import { preserveClearedWorkspaceCell } from '../../api/preserveClearedWorkspaceCell';

vi.mock('../../model/useRunSummary', () => ({
  useRunSummary: () => ({ data: { parents: [], children: [], managers: [], declarants: [], shipments: [] } }),
}));

interface ContentProps {
  model: TableBlockModel;
  dataSource: WorkspaceRow[];
  columns: TableColumnsType<WorkspaceRow>;
  pagination?: { total: number; pageSize: number; current: number } | false;
}

describe('native table row projection', () => {
  it('changes the vehicle order without filtering trips and resets only the page', async () => {
    const engine = new FlowEngine();
    const table = requireModel(engine.createModel({ use: TableBlockModel }), TableBlockModel);
    const resource = engine.createResource(MultiRecordResource<WorkspaceRow>);
    table.context.defineProperty('resource', { value: resource });
    resource.addRequestParameter('workspaceGroupByRun', true);
    resource.setPage(3);
    const refresh = vi.spyOn(resource, 'refresh').mockResolvedValue(undefined);
    render(<WorkspaceVehicleSort table={table} />);
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Сначала старые ТС' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(resource.getRequestParameter('workspaceTripOrder')).toBe('oldest');
    fireEvent.click(await screen.findByRole('button', { name: 'Сначала новые ТС' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(resource.getRequestParameter('workspaceTripOrder')).toBe('recent');
    expect(resource.getRequestParameter('workspaceTripFilter')).toBeNull();
    expect(resource.getRequestParameter('workspaceGroupByRun')).toBe(true);
    expect(resource.getPage()).toBe(1);
  });

  it('merges only group cells, preserves native shipment cells and paginates by trips', () => {
    const table = requireModel(new FlowEngine().createModel({ use: TableBlockModel }), TableBlockModel);
    const rows = [{ id: '10:100' }, { id: '10:101' }, { id: '11:100' }, { id: '12:0' }];
    const meta = {
      editableShipmentFields: ['status', 'invoice_number'],
      editableShipmentRows: ['10:100'],
      shipmentCount: 2,
      vehicleCount: 3,
      tripCount: 1,
      runTotals: {},
      shipmentRuns: {},
      trips: [{ number: 12, runIds: ['10', '11'], shipmentCount: 2 }],
    };
    table.context.defineProperty('resource', { value: { getMeta: () => meta } });
    const nativeRender = vi.fn(() => 'source value');
    const nativeOnCell = () => ({ title: 'native cell', editable: true });
    const readOnlyCell = (): React.TdHTMLAttributes<HTMLTableCellElement> & { editable: boolean } => ({
      editable: false,
    });
    let result: ContentProps | undefined;
    function Content(props: ContentProps) {
      result = props;
      return null;
    }
    render(
      <WorkspaceTableContext.Provider
        value={{
          table,
          groups: workspaceGroups(rows, meta),
          selectRun: vi.fn(),
        }}
      >
        <WorkspaceTableProjection
          table={table}
          native={
            <Content
              model={table}
              dataSource={rows}
              pagination={{ total: 2, pageSize: 1, current: 1 }}
              columns={[
                { dataIndex: 'run_number' },
                { dataIndex: 'registration_number' },
                { dataIndex: 'declarant_names' },
                { dataIndex: 'manager_names' },
                { dataIndex: 'departure_city_name' },
                { dataIndex: 'shipment_number', render: nativeRender, onCell: nativeOnCell },
                { dataIndex: 'status', onCell: nativeOnCell },
                { dataIndex: 'invoice_number', onCell: readOnlyCell },
              ]}
            />
          }
        />
      </WorkspaceTableContext.Provider>,
    );
    expect(result?.dataSource).toEqual(rows);
    expect(result?.pagination).toBe(false);
    expect(screen.queryByText(/процесс.*·.*ТС.*·.*карточки ДТ/)).toBeNull();
    expect(screen.getByText('2')).toBeVisible();
    if (!result) throw new Error('Таблица не отрисована');
    const [trip, vehicle] = result.columns;
    expect(trip.onCell?.(rows[0], 0)).toMatchObject({ rowSpan: 3 });
    expect(trip.onCell?.(rows[2], 2)).toMatchObject({ rowSpan: 0 });
    expect(trip.onCell?.(rows[3], 3)).toMatchObject({ rowSpan: 1 });
    expect(vehicle.onCell?.(rows[0], 0)).toMatchObject({ rowSpan: 2 });
    expect(vehicle.onCell?.(rows[1], 1)).toMatchObject({ rowSpan: 0 });
    expect(vehicle.onCell?.(rows[2], 2)).toMatchObject({ rowSpan: 1 });
    const columns = result?.columns.slice(2);
    expect(columns?.[0].onCell?.(rows[0], 1)).toEqual({
      title: 'native cell',
      editable: false,
      'aria-selected': false,
      'data-lc-card': '100',
      tabIndex: 0,
    });
    expect(columns?.[1].onCell?.(rows[0], 1)).toEqual({ title: 'native cell', editable: true });
    expect(columns?.[1].onCell?.(rows[2], 2)).toMatchObject({ editable: false });
    expect(columns?.[2].onCell?.(rows[0], 1)).toMatchObject({ editable: false });
    expect(columns?.[0].onCell?.(rows[3], 3)).not.toHaveProperty('editable');
    expect(columns?.[0].onCell?.(rows[3], 3)).toMatchObject({ colSpan: 3 });
    expect(columns?.[1].onCell?.(rows[3], 3)).toMatchObject({ colSpan: 0 });
    const first = columns?.[0];
    if (first && 'render' in first) expect(first.render?.('100', rows[0], 1)).toBe('source value');
    if (first && 'render' in first) {
      render(<>{first.render?.(null, rows[3], 6)}</>);
      expect(screen.getByText('Карточек ДТ пока нет')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Добавить карточку ДТ' })).not.toBeInTheDocument();
    }
    expect(nativeRender).toHaveBeenCalledWith('100', rows[0], 1);
  });
});

it('applies the native editor result to its source row and ignores a stale snapshot', () => {
  const engine = new FlowEngine();
  engine.registerModels({ LogisticsWorkspaceTableBlockModel, TableBlockModel });
  const workspace = engine.createModel<LogisticsWorkspaceTableBlockModel>({
    use: 'LogisticsWorkspaceTableBlockModel',
    subModels: { table: { use: 'TableBlockModel' } },
  });
  const resource = engine.createResource(MultiRecordResource<WorkspaceRow>);
  const edited = { id: '10:100', status: 'queue' };
  const other = { id: '10:101', status: 'queue' };
  resource.setData([edited, other]);
  workspace.context.initializeTableResource(resource, requireModel(workspace.subModels?.table, TableBlockModel));
  edited.status = 'release';
  resource.setItem(1, edited);
  expect(resource.getData()).toEqual([{ id: '10:100', status: 'release' }, other]);
  const refreshed = { id: edited.id, status: 'inspection' };
  resource.setData([other, refreshed]);
  resource.setItem(0, edited);
  expect(resource.getData()).toEqual([other, refreshed]);
});

it('preserves a cleared value through the native resource serialization only on a workspace quick edit', async () => {
  const engine = new FlowEngine();
  const api = new APIClient();
  engine.context.defineProperty('api', { value: api });
  const wire = vi.fn(async (config) => ({ config, data: {}, status: 200, headers: {}, statusText: 'OK' }));
  api.axios.defaults.adapter = wire;
  api.axios.interceptors.request.use(preserveClearedWorkspaceCell);
  const resource = engine.createResource(SingleRecordResource);
  resource.setResourceName('logistics_work_items').setFilterByTk('10:100');
  const data = { additional_check_response_deadline: undefined };
  await resource.save(data, { refresh: false });
  expect(wire).toHaveBeenCalledWith(expect.objectContaining({ data: '{"additional_check_response_deadline":null}' }));
  expect(preserveClearedWorkspaceCell({ url: 'shipments:update', method: 'post', data }).data).toBe(data);
  const readonly = { company_name: undefined };
  expect(
    preserveClearedWorkspaceCell({ url: 'logistics_work_items:update', method: 'post', data: readonly }).data,
  ).toBe(readonly);
});

it('keeps the full card entry point without offering to add a shipment in the sidebar', () => {
  const table = requireModel(new FlowEngine().createModel({ use: TableBlockModel }), TableBlockModel);
  render(
    <WorkspaceTableContext.Provider
      value={{
        table,
        groups: workspaceGroups([
          { id: '10:0', run_number: 30, registration_number: 'Р 762 МН', transport_type: 'road' },
        ]),
        selectedRunId: '10',
        selectRun: vi.fn(),
      }}
    >
      <WorkspaceRunSidebar />
    </WorkspaceTableContext.Provider>,
  );

  expect(screen.getByText('Автомобильная перевозка')).toBeVisible();
  expect(screen.queryByText(/ТС №|Р 762 МН/)).toBeNull();
  expect(screen.getByText('Карточек ДТ пока нет')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Добавить карточку ДТ/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Открыть полную карточку ТС' })).toBeVisible();
});

it('показывает в краткой карточке госномера обеих связанных машин', async () => {
  const api = new APIClient();
  const related = {
    parent_runs: [{ id: '601', run_number: 46, vehicle: { registration_number: 'A001' } }],
    child_runs: [{ id: '602', run_number: 50, registration_number_input: 'A002' }],
  };
  api.axios.defaults.adapter = async (config) => {
    const run = config.url?.includes('transport_runs:get');
    if (run)
      expect(config.params.appends).toEqual(expect.arrayContaining(['parent_runs.vehicle', 'child_runs.vehicle']));
    return { config, data: { data: run ? related : [] }, status: 200, headers: {}, statusText: 'OK' };
  };
  const summary = await new WorkspaceSummaryApi(api).get('600');
  expect(summary.parents).toEqual([{ id: '601', registration: 'A001' }]);
  expect(summary.children).toEqual([{ id: '602', registration: 'A002' }]);
});
