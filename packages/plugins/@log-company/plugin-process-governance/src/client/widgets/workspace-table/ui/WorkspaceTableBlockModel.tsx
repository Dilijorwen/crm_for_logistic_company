/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { BlockModel, TableBlockModel } from '@nocobase/client';
import { observer } from '@formily/react';
import {
  DATA_SOURCE_DIRTY_EVENT,
  FlowModelRenderer,
  MultiRecordResource,
  observable,
  type FlowModel,
} from '@nocobase/flow-engine';
import { theme } from 'antd';
import React from 'react';
import type { WorkspaceRow, WorkspaceTableMeta } from '../../../../shared/workspace';
import { workspaceRecordIds } from '../../../shared/lib';
import { workspaceGroups, synchronizedShipmentSelection } from '../model/workspaceGroups';
import { WorkspaceTableContext } from '../model/WorkspaceTableContext';
import { WorkspaceTableProjection } from './WorkspaceTableProjection';
import { WorkspaceRunSidebar } from './WorkspaceRunSidebar';
import { preserveClearedWorkspaceCell } from '../api/preserveClearedWorkspaceCell';

const WorkspaceGroupedTable = observer(
  ({ model, table }: { model: LogisticsWorkspaceTableBlockModel; table: TableBlockModel }) => {
    const { token } = theme.useToken();
    const resource = table.context.resource as MultiRecordResource<WorkspaceRow> | undefined;
    const rows = resource?.getData() || [];
    const groups = workspaceGroups(rows, resource?.getMeta('workspace') as WorkspaceTableMeta | undefined);
    const selected = groups.some((group) => group.id === model.workspaceState.selectedRunId);
    const scope = `lc-workspace-bands-${table.uid}`;
    return (
      <WorkspaceTableContext.Provider
        value={{
          table,
          groups,
          selectedRunId: model.workspaceState.selectedRunId,
          overviewRequest: model.workspaceState.overviewRequest,
          selectRun: (id) => {
            model.workspaceState.selectedRunId = id;
            model.workspaceState.overviewRequest = undefined;
          },
        }}
      >
        <div className={scope}>
          <style>{`
        .${scope} .lc-workspace-layout{display:grid;grid-template-columns:minmax(0,1fr) ${
          selected ? '360px' : ''
        };gap:${token.margin}px;align-items:start;}
        .${scope} .lc-workspace-list{min-width:0;}
        .${scope} td.lc-workspace-trip{position:relative;background:${
          token.colorPrimaryBg
        }!important;box-shadow:inset 3px 0 ${token.colorPrimary};font-size:${
          token.fontSizeSM
        }px;text-align:center;white-space:normal;line-height:1.55;color:${token.colorTextSecondary};}
        .${scope} td.lc-workspace-trip button{font-weight:600;}
        .${scope} .lc-process-title{display:flex;justify-content:center;align-items:center;}
        .${scope} .lc-process-title button{position:relative;}
        .${scope} td.lc-workspace-trip.is-folded{background:${token.colorBgContainer}!important;box-shadow:none;}
        .${scope} .lc-workspace-summary{padding:0!important;}
        .${scope} .lc-process-summary{font-size:${token.fontSizeSM}px;color:${
          token.colorTextSecondary
        };white-space:normal;
          max-width:100%;height:auto;padding:${token.paddingXS}px;}
        .${scope} .lc-process-summary .ant-typography{font-size:inherit;color:${token.colorPrimaryText};}
        .${scope} .lc-workspace-list tr[data-lc-peer]>td:not(.lc-workspace-vehicle):not(.lc-workspace-trip),
        .${scope} .lc-workspace-list td[data-lc-peer]{background:${token.colorPrimaryBg}!important;}
        .${scope} .lc-workspace-list td[data-lc-peer]{box-shadow:inset 3px 0 ${token.colorPrimary};}
        .${scope} .lc-process-overview{position:absolute;inset:0;cursor:pointer;background:transparent;border:0;}
        .${scope} .lc-process-overview:hover{background:${token.colorFillTertiary};}
        .${scope} td.lc-workspace-vehicle{padding:0!important;white-space:normal;border-right:1px solid ${
          token.colorBorderSecondary
        };}
        .${scope} .lc-workspace-run-group{width:100%;}
        .${scope} .lc-workspace-list .ant-table-tbody>tr:has(>td.lc-workspace-trip)>td{border-top:3px solid ${
          token.colorFillSecondary
        };}
        .${scope} .lc-workspace-run-group.is-selected{background:${token.colorPrimaryBg};box-shadow:inset 3px 0 ${
          token.colorPrimary
        };}
        .${scope} .lc-workspace-run-header{display:flex;align-items:center;width:100%;box-sizing:border-box;gap:${
          token.marginXS
        }px;padding:${token.paddingSM}px ${token.paddingXS}px;cursor:pointer;}
        .${scope} .lc-workspace-run-title{flex:1 1 0;min-width:0;overflow-wrap:anywhere;}
        .${scope} .lc-workspace-run-title a{font-size:${token.fontSize}px;}
        .${scope} .lc-workspace-run-subtitle{display:grid;gap:2px;margin-top:5px;font-size:${
          token.fontSizeSM
        }px;color:${token.colorTextSecondary};}
        .${scope} .lc-workspace-transport-icon{font-size:24px;color:${token.colorPrimary};}
        .${scope} .lc-workspace-empty-run{padding:${token.paddingSM}px;color:${token.colorTextTertiary};}
        .${scope} .lc-workspace-sidebar{padding:${token.paddingSM}px;border:1px solid ${
          token.colorBorderSecondary
        };border-radius:${token.borderRadiusLG}px;background:${
          token.colorBgContainer
        };max-height:calc(100vh - 180px);overflow:auto;position:sticky;top:${token.margin}px;}
        .${scope} .lc-workspace-sidebar-heading{display:flex;justify-content:space-between;align-items:center;}
        .${scope} .lc-workspace-summary-shipment{display:flex;gap:${token.marginXS}px;align-items:center;padding:${
          token.paddingXS
        }px 0;border-bottom:1px solid ${token.colorBorderSecondary};}
        .${scope} .lc-workspace-summary-shipment>div{flex:1;min-width:0;}
        .${scope} .lc-workspace-secondary{color:${token.colorTextTertiary};font-size:${
          token.fontSizeSM
        }px;overflow-wrap:anywhere;}
        .${scope} .ant-collapse-content-box{padding:${token.paddingSM}px!important;}
        @media(max-width:1100px){.${scope} .lc-workspace-layout{grid-template-columns:minmax(0,1fr);}.${scope} .lc-workspace-sidebar{position:static;max-height:none;}}
      `}</style>
          <div className="lc-workspace-layout">
            <div className="lc-workspace-list">
              <FlowModelRenderer model={table as unknown as FlowModel} showFlowSettings={true} />
            </div>
            {selected && <WorkspaceRunSidebar />}
          </div>
        </div>
      </WorkspaceTableContext.Provider>
    );
  },
);

/** Keeps the original configurable/personalized table and decorates its run groups. */
export class LogisticsWorkspaceTableBlockModel extends BlockModel {
  readonly workspaceState = observable.deep({
    selectedRunId: undefined as string | undefined,
    overviewRequest: undefined as { target: string } | undefined,
  });
  private readonly initialized = new WeakSet<MultiRecordResource>();
  private requestInterceptor?: number;

  private get nativeTable(): TableBlockModel {
    const table: unknown = this.subModels?.table;
    if (!(table instanceof TableBlockModel)) throw new Error('Native workspace table is not configured');
    return table;
  }

  onInit(options: unknown) {
    super.onInit(options);
    this.context.defineMethod('decorateTableElement', (element: React.ReactElement, table: TableBlockModel) =>
      table.uid === this.nativeTable.uid ? <WorkspaceTableProjection native={element} table={table} /> : element,
    );
    this.context.defineMethod(
      'initializeTableResource',
      (resource: MultiRecordResource<WorkspaceRow>, table: TableBlockModel) => {
        if (table.uid !== this.nativeTable.uid || this.initialized.has(resource)) return;
        this.initialized.add(resource);
        resource.addRequestParameter('workspaceGroupByRun', true);
        // Ant sends an empty pagination object on sort when a separate pager handles whole trips.
        const setPageSize = resource.setPageSize.bind(resource);
        resource.setPageSize = (size) => (size == null ? resource : setPageSize(size));
        const setItem = resource.setItem.bind(resource);
        resource.setItem = (_index, row) => {
          // Collapsed groups shift the native table index. Skip stale rows replaced by a refresh.
          const currentIndex = resource.getData().indexOf(row);
          if (currentIndex >= 0) setItem(currentIndex, row);
        };
        const setSelected = resource.setSelectedRows.bind(resource);
        resource.setSelectedRows = (requested: WorkspaceRow[]) =>
          setSelected(synchronizedShipmentSelection(resource.getSelectedRows(), requested, resource.getData()));
        Object.assign(table.rowSelectionProps, {
          preserveSelectedRowKeys: true,
          getCheckboxProps: (row: WorkspaceRow) => ({ disabled: !workspaceRecordIds(row.id)?.shipmentId }),
          onCell: (row: WorkspaceRow) => (!workspaceRecordIds(row.id)?.shipmentId ? { colSpan: 0 } : {}),
        });
      },
    );
    this.context.defineMethod('getWorkspaceShipmentRuns', (shipmentId: string) => {
      const table = this.nativeTable;
      const meta = table.context.resource?.getMeta('workspace') as WorkspaceTableMeta | undefined;
      return meta?.shipmentRuns[shipmentId] || [];
    });
    this.context.defineMethod('selectWorkspaceRun', (id: string, target?: string) => {
      this.workspaceState.selectedRunId = id;
      this.workspaceState.overviewRequest = target ? { target } : undefined;
    });
  }

  renderComponent() {
    return <WorkspaceGroupedTable model={this} table={this.nativeTable} />;
  }

  onMount() {
    super.onMount();
    this.requestInterceptor ??= this.context.api.axios.interceptors.request.use(preserveClearedWorkspaceCell);
    this.flowEngine.emitter.on(DATA_SOURCE_DIRTY_EVENT, this.refreshTable);
  }

  onUnmount() {
    if (this.requestInterceptor !== undefined) {
      this.context.api.axios.interceptors.request.eject(this.requestInterceptor);
      this.requestInterceptor = undefined;
    }
    this.flowEngine.emitter.off(DATA_SOURCE_DIRTY_EVENT, this.refreshTable);
    super.onUnmount();
  }

  private readonly refreshTable = async () => {
    try {
      await this.nativeTable.resource.refresh();
    } catch (error) {
      console.error('Не удалось обновить рабочий список.', error);
    }
  };
}
LogisticsWorkspaceTableBlockModel.define({ label: 'Процессы с панелью ТС' });
