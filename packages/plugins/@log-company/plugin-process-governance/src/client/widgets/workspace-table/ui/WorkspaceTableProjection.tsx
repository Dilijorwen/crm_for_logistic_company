/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Space, Table, Pagination, type PaginationProps, type TableColumnsType } from 'antd';
import type { TableBlockModel } from '@nocobase/client';
import { observer } from '@nocobase/flow-engine';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceRow } from '../../../../shared/workspace';
import { WORKSPACE_QUICK_EDIT_FIELDS } from '../../../../shared/workspace';
import { workspaceRecordIds } from '../../../shared/lib';
import { groupedTableRows, processKey } from '../model/workspaceGroups';
import { useWorkspaceTable } from '../model/WorkspaceTableContext';
import { WorkspaceShipmentDetachButton } from '../../../features/workspace-actions';
import { ProcessSummary, TripCell, WorkspaceVehicleSort } from './WorkspaceTrip';
import { WorkspaceRunHeader } from './WorkspaceRunHeader';
import { observeVehicleRowHeights } from './vehicleRowHeights';

interface NativeTableContentProps {
  model?: TableBlockModel;
  children?: React.ReactNode;
  columns?: TableColumnsType<WorkspaceRow>;
  dataSource?: WorkspaceRow[];
  pagination?: PaginationProps | false;
}

export const WorkspaceTableProjection = observer(
  ({ native, table }: { native: React.ReactElement; table: TableBlockModel }) => {
    const container = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      if (container.current) return observeVehicleRowHeights(container.current);
    }, []);
    const state = useWorkspaceTable();
    const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
    const { rows, cells } = groupedTableRows(state.groups, folded);
    const fixed = table.context.isMobileLayout ? undefined : 'left';
    const prefix: TableColumnsType<WorkspaceRow> = [
      {
        title: 'Процесс',
        key: 'workspace-trip',
        width: 168,
        align: 'center',
        fixed,
        onCell: (row) => ({
          rowSpan: cells.get(row.id)?.tripSpan ?? 0,
          className: row.workspaceHeader ? 'lc-workspace-trip is-folded' : 'lc-workspace-trip',
        }),
        render: (_, row) => {
          const cell = cells.get(row.id);
          if (!cell?.tripSpan) return null;
          const trip = cell.group.trip;
          function toggle() {
            if (!trip) return;
            const key = processKey(trip);
            if (!folded.has(key) && state.selectedRunId && trip.runIds.includes(state.selectedRunId)) {
              state.selectRun(undefined);
            }
            setFolded((current) => {
              const next = new Set(current);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              return next;
            });
          }
          return <TripCell trip={trip} folded={Boolean(row.workspaceHeader)} toggle={toggle} />;
        },
      },
      {
        title: (
          <Space>
            Транспортное средство
            <WorkspaceVehicleSort table={table} />
          </Space>
        ),
        key: 'workspace-vehicle',
        width: 320,
        fixed,
        onCell: (row) =>
          row.workspaceHeader
            ? { className: 'lc-workspace-summary' }
            : { rowSpan: cells.get(row.id)?.vehicleSpan ?? 0, className: 'lc-workspace-vehicle' },
        render: (_, row) => {
          const cell = cells.get(row.id);
          if (row.workspaceHeader && cell?.group.trip)
            return <ProcessSummary trip={cell.group.trip} runId={cell.group.id} />;
          return cell?.vehicleSpan ? <WorkspaceRunHeader group={cell.group} /> : null;
        },
      },
      Table.SELECTION_COLUMN,
    ];
    const unlink: TableColumnsType<WorkspaceRow>[number] = {
      key: 'workspace-unlink',
      title: '',
      width: 48,
      align: 'center',
      onCell: (row) => (row.workspaceHeader ? { colSpan: 0 } : {}),
      render: (_, row) => {
        const ids = workspaceRecordIds(row.id);
        return ids?.shipmentId ? (
          <WorkspaceShipmentDetachButton host={table} runId={ids.runId} shipmentId={ids.shipmentId} />
        ) : null;
      },
    };
    function project(node: React.ReactNode): React.ReactNode {
      if (!React.isValidElement<NativeTableContentProps>(node)) return node;
      if (node.props.model !== table || !node.props.columns || !node.props.dataSource) {
        return node.props.children
          ? React.cloneElement(node, undefined, React.Children.map(node.props.children, project))
          : node;
      }
      const columns = node.props.columns.filter((column) => !column.hidden);
      if (!columns.length) columns.push({ key: 'workspace-empty' });
      const projected = columns.map((column, index) => ({
        ...column,
        onCell: (row: WorkspaceRow, rowIndex?: number) => {
          if (row.workspaceHeader || !workspaceRecordIds(row.id)?.shipmentId) {
            return {
              // Empty vehicles skip selection. A folded process also skips the unlink cell.
              colSpan: index === 0 ? columns.length + (row.workspaceHeader ? 2 : 1) : 0,
              className: 'lc-workspace-group-cell',
              style: { padding: 0 },
            };
          }
          const cell = column.onCell?.(row, rowIndex) || {};
          if (!('editable' in cell) || !cell.editable) return cell;
          const field = 'dataIndex' in column ? column.dataIndex : undefined;
          return { ...cell, editable: typeof field === 'string' && WORKSPACE_QUICK_EDIT_FIELDS.has(field) };
        },
        render: (value: unknown, row: WorkspaceRow, rowIndex: number) => {
          if (row.workspaceHeader) return null;
          const ids = workspaceRecordIds(row.id);
          if (!ids?.shipmentId)
            return index === 0 ? <div className="lc-workspace-empty-run">Карточек ДТ пока нет</div> : null;
          return 'render' in column && column.render ? column.render(value, row, rowIndex) : (value as React.ReactNode);
        },
      }));
      // Ant Table slices by physical rows. Here one page contains whole trips of variable size.
      const content = React.cloneElement(node, {
        columns: [...prefix, ...projected, unlink],
        dataSource: rows,
        pagination: false,
      });
      const paging = node.props.pagination;
      if (!paging || !paging.total) return content;
      return (
        <>
          {content}
          <Pagination
            {...paging}
            disabled={table.resource.loading}
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              alignItems: 'center',
              flexWrap: 'wrap',
              marginTop: 16,
            }}
            showTotal={undefined}
            locale={{ ...paging.locale, items_per_page: 'групп / стр.' }}
            onChange={async (current, size) => {
              const previousPage = table.resource.getPage();
              const previousSize = table.resource.getPageSize();
              table.resource.setPage(size === paging.pageSize ? current : 1);
              table.resource.setPageSize(size);
              try {
                await table.resource.refresh();
              } catch {
                table.resource.setPageSize(previousSize);
                table.resource.setPage(previousPage);
                table.context.message.error('Не удалось загрузить страницу. Повторите попытку.');
              }
            }}
          />
        </>
      );
    }
    return <div ref={container}>{project(native)}</div>;
  },
);
