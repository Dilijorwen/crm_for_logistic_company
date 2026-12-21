/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Application, TableBlockModel } from '@nocobase/client';
import { MultiRecordResource } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';
import { requireModel } from '../../../../shared/lib/__tests__/workspaceFixtures';
import type { TableProps } from 'antd';
import { TableTemplatesBlockModel } from '../../../../../../../plugin-table-personalization/src/client/widgets/table-templates';
import type { WorkspaceRow } from '../../../../../shared/workspace';
import { LogisticsWorkspaceTableBlockModel } from '../WorkspaceTableBlockModel';

function setup() {
  const app = new Application();
  const engine = app.flowEngine;
  engine.context.defineProperty('app', { value: app });
  engine.context.defineProperty('view', { value: { inputArgs: {} } });
  engine.context.dataSourceManager.getDataSource('main')?.addCollection({
    name: 'logistics_work_items',
    filterTargetKey: 'id',
    fields: [
      { name: 'id', type: 'string', interface: 'input' },
      { name: 'shipment_number', type: 'integer', interface: 'integer' },
    ],
  });
  engine.registerModels({ LogisticsWorkspaceTableBlockModel, TableBlockModel: TableTemplatesBlockModel });
  const owner = engine.createModel<LogisticsWorkspaceTableBlockModel>({
    uid: 'workspace',
    use: 'LogisticsWorkspaceTableBlockModel',
    subModels: {
      table: {
        uid: 'native-table',
        use: 'TableBlockModel',
        stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'logistics_work_items' } } },
      },
    },
  });
  const table = requireModel(owner.subModels?.table, TableBlockModel);
  return { owner, table, resource: table.resource as MultiRecordResource<WorkspaceRow> };
}

describe('workspace integration with native columns and templates', () => {
  it('initializes grouping before the native resource makes its first request', () => {
    const { resource, table } = setup();
    expect(resource.getRequestParameter('workspaceGroupByRun')).toBe(true);
    expect(table.use).toBe('TableBlockModel');
    expect(table).toBeInstanceOf(TableTemplatesBlockModel);
  });

  it('keeps the group page size when native sorting omits pagination', () => {
    const { resource } = setup();
    resource.setPageSize(50);
    Reflect.apply(resource.setPageSize, resource, []);
    expect(resource.getRequestParameter('pageSize')).toBe(50);
    resource.setPageSize(20);
    expect(resource.getPageSize()).toBe(20);
  });

  it('показывает в первом заголовке настройки без выбора строк', () => {
    const { table } = setup();
    const selection: NonNullable<TableProps<WorkspaceRow>['rowSelection']> = table.rowSelectionProps;
    expect(selection.hideSelectAll).toBe(true);
    expect(selection.columnWidth).toBe(34);
    expect(selection.onCell?.({ id: '10:100' }, 0)).toEqual({ colSpan: 0 });
    expect(selection.renderCell?.(false, { id: '10:100' }, 0, 'выбор')).toBeNull();
  });

  it('передаёт порядок ТС при обновлении таблицы с настроенным фильтром', async () => {
    const { table, resource } = setup();
    const send = vi.spyOn(table.context.api, 'request').mockResolvedValue({ data: { data: [], meta: {} } });
    resource.addRequestParameter('searchTerm', 'ABC');
    for (const order of ['oldest', 'recent']) {
      resource.addRequestParameter('workspaceTripOrder', order);
      await resource.refresh();
      expect(send.mock.calls.at(-1)?.[0].params).toMatchObject({
        workspaceTripOrder: order,
        workspaceGroupByRun: true,
        searchTerm: 'ABC',
      });
    }
  });

  it('resolves current link metadata without mutating the root view', () => {
    const { owner, table, resource } = setup();
    resource.setMeta({
      workspace: {
        shipmentCount: 1,
        runTotals: { '10': 1 },
        shipmentRuns: {
          '100': [
            { id: '10', run_number: 30 },
            { id: '11', run_number: 31 },
          ],
        },
      },
    });
    const select = table.context.selectWorkspaceRun as (id: string, target?: string) => void;
    const getLinks = table.context.getWorkspaceShipmentRuns as (id: string) => unknown[];
    select('10', '11');
    expect(owner.workspaceState.overviewRequest?.target).toBe('11');
    expect(owner.workspaceState.selectedView).toBe('vehicle');
    select('10');
    expect(owner.workspaceState.overviewRequest).toBeUndefined();
    expect(owner.workspaceState.selectedView).toBe('process');
    expect(owner.workspaceState.selectedRunId).toBe('10');
    expect(getLinks('100')).toHaveLength(2);
    expect(table.flowEngine.context.view.inputArgs).toEqual({});
  });
});
