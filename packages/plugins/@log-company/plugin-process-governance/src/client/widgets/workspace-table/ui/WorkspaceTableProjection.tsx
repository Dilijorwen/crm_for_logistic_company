/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Space, Pagination, type PaginationProps, type TableColumnsType } from 'antd';
import type { TableBlockModel } from '@nocobase/client';
import { observer } from '@nocobase/flow-engine';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceRow, WorkspaceTableMeta } from '../../../../shared/workspace';
import { workspaceRecordIds } from '../../../shared/lib';
import { useWorkspaceCargo } from '../../../shared/ui';
import { CargoCount, CargoHeading } from './WorkspaceCargo';
import { groupedTableRows, processKey } from '../model/workspaceGroups';
import { useWorkspaceTable } from '../model/WorkspaceTableContext';
import { DeadlineIndicator, deadlineToday, useLocalDay } from './DeadlineIndicator';
import { useSharedCardHighlight } from './useSharedCardHighlight';
import { ClientProcessToolbar, ProcessSummary, TripCell, WorkspaceVehicleSort } from './WorkspaceTrip';
import { WorkspaceRunHeader } from './WorkspaceRunHeader';
import { observeVehicleRowHeights } from './vehicleRowHeights';

const SUMMARY_FIELDS = new Set([
  'run_number',
  'registration_number',
  'departure_city_name',
  'manager_name',
  'declarant_name',
  'manager_names',
  'declarant_names',
  'process_card_number',
]);

interface NativeTableContentProps {
  model?: TableBlockModel;
  children?: React.ReactNode;
  columns?: TableColumnsType<WorkspaceRow>;
  dataSource?: WorkspaceRow[];
  pagination?: PaginationProps | false;
}

interface ProjectedTable extends TableBlockModel {
  getProjectedHeader?(
    uid: string,
    label: string,
    defaultWidth: number,
    title: React.ReactNode,
  ): { title: React.ReactNode; width: number };
}

export const WorkspaceTableProjection = observer(
  ({ native, table, stacked = false }: { native: React.ReactElement; table?: ProjectedTable; stacked?: boolean }) => {
    const container = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      if (container.current) return observeVehicleRowHeights(container.current);
    }, []);
    const state = useWorkspaceTable();
    const cargo = useWorkspaceCargo();
    const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
    const { rows, cells } = groupedTableRows(state.groups, folded, stacked);
    const meta = table?.context.resource?.getMeta('workspace') as WorkspaceTableMeta | undefined;
    const editableFields = new Set(meta?.editableShipmentFields);
    const editableRows = meta?.editableShipmentRows && new Set(meta.editableShipmentRows);
    const today = useLocalDay();
    const { events, selection, toggleReexport } = useSharedCardHighlight(rows);
    const card = selection && 'card' in selection ? selection.card : undefined;
    const reexport = selection && 'source' in selection ? selection : undefined;
    const vehicles = new Set(
      reexport
        ? [reexport.vehicle, reexport.source]
        : state.groups
            .filter((group) => card && group.shipments.some((row) => workspaceRecordIds(row.id)?.shipmentId === card))
            .map((group) => group.id),
    );
    const trace = reexport ? 'reexport' : 'card';
    const fixed = !table || table.context.isMobileLayout ? undefined : 'left';
    function header(key: string, label: string, width: number, title: React.ReactNode = label) {
      return { key, ...(table?.getProjectedHeader?.(key, label, width, title) ?? { title, width }) };
    }
    function processCell(row: WorkspaceRow) {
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
      return <TripCell trip={trip} folded={!!trip && folded.has(processKey(trip))} toggle={toggle} />;
    }
    const prefix = (shipmentColumnCount: number): TableColumnsType<WorkspaceRow> => [
      {
        ...header('workspace-trip', 'Процесс', table ? 120 : 112),
        align: 'center',
        fixed,
        onCell: (row) => ({
          // The settings icon occupies the first header slot. The process spans both slots below.
          colSpan: table ? 2 : 1,
          rowSpan: cells.get(row.id)?.tripSpan ?? 0,
          className:
            state.selectedView === 'process' &&
            state.selectedRunId &&
            cells.get(row.id)?.group.trip?.runIds.includes(state.selectedRunId)
              ? 'lc-workspace-trip is-selected'
              : 'lc-workspace-trip',
        }),
        render: (_, row) => processCell(row),
      },
      {
        ...header(
          'workspace-vehicle',
          'ТС',
          table ? 170 : stacked ? 108 : 148,
          table ? (
            <Space size={4}>
              ТС
              <WorkspaceVehicleSort table={table} />
            </Space>
          ) : (
            'ТС'
          ),
        ),
        fixed,
        onCell: (row) =>
          row.workspaceHeader
            ? { className: 'lc-workspace-summary', colSpan: 1 + shipmentColumnCount }
            : {
                rowSpan: cells.get(row.id)?.vehicleSpan ?? 0,
                className: 'lc-workspace-vehicle',
                'data-lc-trace': vehicles.has(cells.get(row.id)?.group.id ?? '') ? trace : undefined,
                onClick: (event) => {
                  if (event.currentTarget === event.target) state.selectRun(cells.get(row.id)?.group.id, 'vehicle');
                },
              },
        render: (_, row) => {
          const cell = cells.get(row.id);
          if (row.workspaceHeader && cell?.group.trip) {
            const summary = <ProcessSummary trip={cell.group.trip} />;
            return stacked ? (
              <Space wrap>
                {processCell(row)}
                {summary}
              </Space>
            ) : (
              summary
            );
          }
          if (!cell?.vehicleSpan) return null;
          return (
            <WorkspaceRunHeader
              group={cell.group}
              sourceSelected={reexport?.vehicle === cell.group.id ? reexport.source : undefined}
              onReexport={(source) => {
                if (state.groups.some((group) => group.id === source)) toggleReexport(cell.group.id, source);
                else state.selectRun(cell.group.id, 'vehicle', source);
              }}
            />
          );
        },
      },
    ];
    function project(node: React.ReactNode): React.ReactNode {
      if (!React.isValidElement<NativeTableContentProps>(node)) return node;
      if (node.props.model !== table || !node.props.columns || !node.props.dataSource) {
        return node.props.children
          ? React.cloneElement(node, undefined, React.Children.map(node.props.children, project))
          : node;
      }
      const columns = node.props.columns.filter(
        (column) =>
          !column.hidden &&
          (column.key !== 'workspace-cargo' || Boolean(cargo)) &&
          !('dataIndex' in column && typeof column.dataIndex === 'string' && SUMMARY_FIELDS.has(column.dataIndex)),
      );
      if (table && cargo) {
        const index = columns.findIndex((column) => column.key === 'workspace-cargo');
        const cargoColumn: TableColumnsType<WorkspaceRow>[number] = {
          ...header('workspace-cargo', 'Карго', 94, <CargoHeading />),
          align: 'center',
          render: (_, row) => {
            const ids = workspaceRecordIds(row.id);
            return ids?.shipmentId ? <CargoCount runId={ids.runId} shipmentId={ids.shipmentId} /> : null;
          },
        };
        if (index >= 0) columns[index] = { ...columns[index], ...cargoColumn };
        else if (!table.getProjectedHeader || table.context.flowSettingsEnabled) {
          const last = columns.findIndex(
            (column) => 'dataIndex' in column && column.dataIndex === 'application_number',
          );
          columns.splice(last < 0 ? columns.length : last + 1, 0, cargoColumn);
        }
      }
      if (!columns.length) columns.push({ key: 'workspace-empty' });
      const projected = columns.map((column, index) => ({
        ...column,
        onCell: (row: WorkspaceRow, rowIndex?: number) => {
          const ids = workspaceRecordIds(row.id);
          if (row.workspaceHeader || !ids?.shipmentId) {
            return {
              colSpan: !row.workspaceHeader && index === 0 ? columns.length : 0,
              className: 'lc-workspace-group-cell',
              style: { padding: 0 },
            };
          }
          const cell = column.onCell?.(row, rowIndex) || {};
          const selected = reexport ? vehicles.has(ids.runId) : card === ids.shipmentId;
          const number = 'dataIndex' in column && column.dataIndex === 'shipment_number';
          return {
            ...cell,
            ...('editable' in cell && {
              editable: Boolean(
                cell.editable &&
                  'dataIndex' in column &&
                  typeof column.dataIndex === 'string' &&
                  editableFields.has(column.dataIndex) &&
                  (!editableRows || editableRows.has(row.id)),
              ),
            }),
            ...(selected && { 'data-lc-trace': trace }),
            ...(number && { tabIndex: 0, 'data-lc-card': ids.shipmentId, 'aria-selected': selected }),
          };
        },
        render: (value: unknown, row: WorkspaceRow, rowIndex: number) => {
          if (row.workspaceHeader) return null;
          const ids = workspaceRecordIds(row.id);
          if (!ids?.shipmentId)
            return index === 0 ? <div className="lc-workspace-empty-run">Карточек ДТ пока нет</div> : null;
          const content =
            'render' in column && column.render ? column.render(value, row, rowIndex) : (value as React.ReactNode);
          if ('dataIndex' in column && column.dataIndex === 'shipment_number') {
            const due = deadlineToday(row, today);
            if (table && due)
              return (
                <Space size={2}>
                  {content as React.ReactNode}
                  <DeadlineIndicator table={table} rowId={row.id} runId={ids.runId} due={due} />
                </Space>
              );
          }
          return content;
        },
      }));
      // Ant Table slices by physical rows. Here one page contains whole trips of variable size.
      const groupColumns = prefix(columns.length);
      if (stacked) groupColumns.shift();
      const content = React.cloneElement(node, {
        columns: [...groupColumns, ...projected],
        dataSource: rows,
        pagination: false,
      });
      const paging = node.props.pagination;
      if (!table || !paging || !paging.total) return content;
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
    return (
      <div ref={container} {...events}>
        {!table && <ClientProcessToolbar folded={folded} setFolded={setFolded} />}
        {project(native)}
      </div>
    );
  },
);
