/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { APIClient, TableBlockModel } from '@nocobase/client';
import { FlowEngine, MultiRecordResource, SingleRecordResource } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';
import type { TableColumnsType } from 'antd';
import type { WorkspaceRow } from '../../../../../shared/workspace';
import { WorkspaceTableContext } from '../../model/WorkspaceTableContext';
import { workspaceGroups } from '../../model/workspaceGroups';
import { WorkspaceTableProjection } from '../WorkspaceTableProjection';
import { WorkspaceRunSidebar } from '../WorkspaceRunSidebar';
import { LogisticsWorkspaceTableBlockModel } from '../WorkspaceTableBlockModel';
import { preserveClearedWorkspaceCell } from '../../api/preserveClearedWorkspaceCell';

vi.mock('../../model/useRunSummary', () => ({
  useRunSummary: () => ({ data: { parents: [], children: [], managers: [], declarants: [], shipments: [] } }),
}));

interface ContentProps {
  model: TableBlockModel;
  dataSource: WorkspaceRow[];
  columns: TableColumnsType<WorkspaceRow>;
  pagination?: { showTotal(total: number): string };
}

describe('native table row projection', () => {
  it('merges only group cells, preserves native shipment cells and paginates by runs', () => {
    const table = new FlowEngine().createModel({ use: TableBlockModel });
    const rows = [{ id: '10:100' }, { id: '10:101' }, { id: '11:100' }, { id: '12:0' }];
    table.context.defineProperty('resource', { value: { getMeta: () => ({ shipmentCount: 2 }) } });
    const nativeRender = vi.fn(() => 'source value');
    const nativeOnCell = () => ({ title: 'native cell', editable: true });
    let result: ContentProps | undefined;
    function Content(props: ContentProps) {
      result = props;
      return null;
    }
    render(
      <WorkspaceTableContext.Provider
        value={{ table, groups: workspaceGroups(rows), collapsedRunIds: [], selectRun: vi.fn(), toggleRun: vi.fn() }}
      >
        <WorkspaceTableProjection
          table={table}
          native={
            <Content
              model={table}
              dataSource={rows}
              columns={[
                { dataIndex: 'shipment_number', render: nativeRender, onCell: nativeOnCell },
                { dataIndex: 'status', onCell: nativeOnCell },
                { dataIndex: 'invoice_number', onCell: () => ({ editable: false }) },
              ]}
            />
          }
        />
      </WorkspaceTableContext.Provider>,
    );
    expect(result?.dataSource.map((row) => row.id)).toEqual([
      'run:10',
      '10:100',
      '10:101',
      'run:11',
      '11:100',
      'run:12',
      '12:0',
    ]);
    const columns = result?.columns;
    expect(columns?.[0].onCell?.(rows[0], 1)).toEqual({ title: 'native cell', editable: false });
    expect(columns?.[1].onCell?.(rows[0], 1)).toMatchObject({ editable: true });
    expect(columns?.[2].onCell?.(rows[0], 1)).toMatchObject({ editable: false });
    expect(columns?.[0].onCell?.({ id: 'run:10', workspaceHeader: true }, 0)).toMatchObject({ colSpan: 4 });
    expect(columns?.[1].onCell?.({ id: 'run:10', workspaceHeader: true }, 0)).toMatchObject({ colSpan: 0 });
    const first = columns?.[0];
    if (first && 'render' in first) expect(first.render?.('100', rows[0], 1)).toBe('source value');
    if (first && 'render' in first) {
      render(<>{first.render?.(null, rows[3], 6)}</>);
      expect(screen.getByText('Поставок пока нет')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Добавить поставку' })).not.toBeInTheDocument();
    }
    expect(nativeRender).toHaveBeenCalledWith('100', rows[0], 1);
    expect(result?.pagination?.showTotal(2)).toBe('2 рейсов · 2 уникальных поставок');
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
  workspace.context.initializeTableResource(resource, workspace.subModels.table);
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
  const table = new FlowEngine().createModel({ use: TableBlockModel });
  render(
    <WorkspaceTableContext.Provider
      value={{
        table,
        groups: workspaceGroups([{ id: '10:0', run_number: 30, transport_type: 'road' }]),
        selectedRunId: '10',
        collapsedRunIds: [],
        selectRun: vi.fn(),
        toggleRun: vi.fn(),
      }}
    >
      <WorkspaceRunSidebar />
    </WorkspaceTableContext.Provider>,
  );

  expect(screen.getByText('Поставок пока нет')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Добавить поставку/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Открыть полную карточку рейса' })).toBeVisible();
});
