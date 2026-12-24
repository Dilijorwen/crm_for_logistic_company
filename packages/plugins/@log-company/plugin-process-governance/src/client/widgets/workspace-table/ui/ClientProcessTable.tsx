/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App, Button, Table, theme, type TableColumnsType } from 'antd';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { LOGISTICS_STATUS_OPTIONS } from '../../../../shared/logistics';
import type { WorkspaceRow, WorkspaceTrip } from '../../../../shared/workspace';
import { openWorkspaceRun } from '../../../features/workspace-actions';
import { workspaceRecordIds, type WorkspaceViewHost } from '../../../shared/lib';
import { WorkspaceTableContext } from '../model/WorkspaceTableContext';
import { workspaceGroups } from '../model/workspaceGroups';
import { rowText } from './WorkspaceRunHeader';
import { WorkspaceTableProjection } from './WorkspaceTableProjection';

export function ShipmentStatus({ status }: { status: unknown }) {
  const option = LOGISTICS_STATUS_OPTIONS.find(({ value }) => value === status);
  return option ? (
    <span
      style={{
        display: 'inline-flex',
        gap: 5,
        alignItems: 'center',
        padding: '3px 7px',
        fontSize: 12,
        borderRadius: 5,
        lineHeight: 1.45,
        whiteSpace: 'normal',
        color: 'color-mix(in srgb, ' + option.color + ' 75%, currentColor)',
        background: 'color-mix(in srgb, ' + option.color + ' 10%, transparent)',
      }}
    >
      <span
        aria-hidden
        style={{ width: 6, height: 6, borderRadius: '50%', flex: 'none', background: 'currentColor' }}
      />
      {option.label}
    </span>
  ) : (
    <>—</>
  );
}

interface ClientProcessTableProps {
  host: WorkspaceViewHost;
  readOnly?: boolean;
  rows: WorkspaceRow[];
  trips: WorkspaceTrip[];
  renderOrders?(shipmentId: string): React.ReactNode;
}

export function ClientProcessTable({ host, rows, trips, renderOrders, readOnly }: ClientProcessTableProps) {
  const { token } = theme.useToken();
  const { message } = App.useApp();
  const groups = workspaceGroups(rows, { trips });
  const container = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    if (!container.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setStacked(entry.contentRect.width < 630));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  async function openRow(row: WorkspaceRow) {
    const ids = workspaceRecordIds(row.id);
    if (!ids) return;
    try {
      await openWorkspaceRun(host, ids.runId, row.id);
    } catch {
      message.error('Не удалось открыть процесс');
    }
  }
  function selectRun(id?: string) {
    const group = groups.find((item) => item.id === id);
    if (!readOnly && group) return openRow(group.row);
  }
  function reference(row: WorkspaceRow) {
    const shipmentId = workspaceRecordIds(row.id)?.shipmentId;
    return renderOrders && shipmentId ? renderOrders(shipmentId) : rowText(row, 'invoice_number');
  }
  const columns: TableColumnsType<WorkspaceRow> = [
    {
      title: 'Карточка ДТ',
      dataIndex: 'shipment_number',
      align: 'center',
      width: stacked ? undefined : 120,
      render: (_, row) => {
        const label = row.process_card_number ? '№' + row.process_card_number : 'Открыть';
        return (
          <>
            {readOnly ? (
              <span>{row.process_card_number ? label : '—'}</span>
            ) : (
              <Button
                size="small"
                type="link"
                aria-label={['Карточка ДТ', label, rowText(row, 'registration_number', '')].join(' ').trim()}
                onClick={() => openRow(row)}
              >
                {label}
              </Button>
            )}
            {stacked && <div className="lc-card-reference">{reference(row)}</div>}
          </>
        );
      },
    },
    {
      title: renderOrders ? 'Номер заказа' : 'Инвойс',
      key: 'reference',
      hidden: stacked,
      render: (_, row) => reference(row),
    },
    {
      title: 'Статус ДТ',
      dataIndex: 'status',
      width: stacked ? 100 : 150,
      render: (status) => <ShipmentStatus status={status} />,
    },
  ];
  return (
    <WorkspaceTableContext.Provider
      value={{ table: host, groups, selectRun, client: { openRow: readOnly ? undefined : openRow } }}
    >
      <div ref={container} className="lc-client-processes" data-stacked={stacked}>
        <style>{`
          .lc-client-processes .lc-client-vehicle{display:inline-flex;align-items:center;gap:6px;overflow-wrap:anywhere}
          .lc-client-processes .lc-client-vehicle svg{flex:none}
          .lc-client-processes[data-stacked="true"] .lc-client-vehicle svg{display:none}
          .lc-client-processes[data-stacked="true"] .lc-client-vehicle,
          .lc-client-processes[data-stacked="true"] td.lc-workspace-vehicle button{padding-inline:0;font-size:${
            token.fontSizeSM
          }px;text-align:left}
          .lc-client-processes[data-stacked="true"] td.lc-workspace-vehicle .ant-btn-icon{display:none}
          .lc-client-processes .lc-card-reference{font-size:${token.fontSizeSM}px;color:${
            token.colorTextSecondary
          };overflow-wrap:anywhere}
          .lc-client-processes .lc-workspace-summary{background:${token.colorFillQuaternary}}
          .lc-client-processes .lc-process-title{display:flex;align-items:center;justify-content:center}
          .lc-client-processes td.lc-workspace-trip{background:${token.colorPrimaryBg};font-weight:600}
          .lc-client-processes .lc-process-title button{font-weight:600}
          .lc-client-processes td.lc-workspace-vehicle button{color:${
            token.colorText
          };font-weight:500; padding-inline:0}
          .lc-client-processes td.lc-workspace-vehicle button:hover{color:${token.colorLinkHover}}
          .lc-client-processes td.lc-workspace-vehicle .ant-btn-icon,.lc-client-processes .lc-client-vehicle svg{color:${
            token.colorTextSecondary
          }}
          .lc-client-processes td.lc-workspace-vehicle{cursor:${readOnly ? 'auto' : 'pointer'}}
          .lc-client-processes td.lc-workspace-trip,.lc-client-processes td.lc-workspace-vehicle{vertical-align:top}
          .lc-client-processes .ant-table-container{margin-top:${token.marginXS}px}
          .lc-client-processes td button{height:auto;white-space:normal;overflow-wrap:anywhere;max-width:100%}
          .lc-client-processes tr[data-lc-peer]>td:not(.lc-workspace-vehicle,.lc-workspace-trip),
          .lc-client-processes td[data-lc-peer],.lc-client-processes td[data-lc-trace]{background:${
            token.colorPrimaryBg
          }!important}
        `}</style>
        <WorkspaceTableProjection
          stacked={stacked}
          native={
            <Table<WorkspaceRow>
              size="small"
              aria-label="Процессы клиента"
              rowKey="id"
              columns={columns}
              dataSource={rows}
              pagination={false}
              scroll={{ x: stacked ? 296 : 630 }}
            />
          }
        />
      </div>
    </WorkspaceTableContext.Provider>
  );
}
