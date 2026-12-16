/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CloseOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Empty, Skeleton, Space, Tabs, Tag, Typography, theme } from 'antd';
import React, { useLayoutEffect, useState } from 'react';
import { LOGISTICS_STATUS_COLORS, LOGISTICS_STATUS_LABELS, type LogisticsStatus } from '../../../../shared/logistics';
import { ScopedNativeBlock } from '../../../features/scoped-native-block';
import { openWorkspaceRun } from '../../../features/workspace-actions';
import {
  reexportLinks,
  uniqueShipmentCount,
  useWorkspaceProcess,
  vehicleCount,
  workspaceRecordIds,
} from '../../../shared/lib';
import { useWorkspaceTable } from '../model/WorkspaceTableContext';
import type { WorkspaceRunGroup } from '../model/workspaceGroups';
import { rowText, transportIcon } from './WorkspaceRunHeader';

export function ProcessSidebar({ group }: { group: WorkspaceRunGroup }) {
  const { token } = theme.useToken();
  const { table, selectRun, overviewRequest } = useWorkspaceTable();
  const { data, error, retry } = useWorkspaceProcess(table, group.id, true);
  const [filter, setFilter] = useState<string>();
  const [tab, setTab] = useState('overview');
  useLayoutEffect(() => {
    if (overviewRequest) {
      setTab('overview');
      setFilter(overviewRequest.target);
    }
  }, [overviewRequest]);
  const trip = data?.trip ?? group.trip;
  const vehicles = trip?.vehicles ?? [];
  const active = vehicles.find((vehicle) => vehicle.id === filter);
  const cards = new Map<string, WorkspaceRunGroup['row']>();
  const headers = new Map<string, WorkspaceRunGroup['row']>();
  for (const row of data?.rows ?? []) {
    const ids = workspaceRecordIds(row.id);
    if (!ids) continue;
    headers.set(ids.runId, row);
    if (ids.shipmentId && (!active || active.id === ids.runId)) cards.set(ids.shipmentId, row);
  }
  const open = () => openWorkspaceRun(table, active?.id ?? trip?.runIds[0] ?? group.id);
  const overview = (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <div className="lc-workspace-sidebar-heading">
        <Typography.Text strong>Транспортные средства</Typography.Text>
        {active && (
          <Button type="link" size="small" onClick={() => setFilter(undefined)}>
            Показать все
          </Button>
        )}
      </div>
      {vehicles.map((vehicle) => {
        const row = headers.get(vehicle.id);
        if (!row) return null;
        const selected = vehicle === active;
        return (
          <Card size="small" key={vehicle.id}>
            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              <div className="lc-workspace-sidebar-heading">
                <Typography.Text strong>
                  {transportIcon(row.transport_type)} ТС №{rowText(row, 'run_number')} ·{' '}
                  {rowText(row, 'registration_number')}
                </Typography.Text>
                <Button
                  size="small"
                  type={selected ? 'primary' : 'default'}
                  aria-pressed={selected}
                  aria-label={selected ? 'Показать весь процесс' : 'Карточки ДТ для ТС №' + rowText(row, 'run_number')}
                  onClick={() => setFilter(selected ? undefined : vehicle.id)}
                >
                  {uniqueShipmentCount(vehicle.shipmentIds.length)}
                </Button>
              </div>
              {['departure_city_name', 'manager_names', 'declarant_names'].map(
                (field, index) =>
                  field in row && (
                    <div key={field} className="lc-workspace-secondary">
                      {['Город отправления', 'Менеджер', 'Декларант'][index]} · {rowText(row, field)}
                    </div>
                  ),
              )}
              {reexportLinks(trip, vehicle.id).map((link) => (
                <Typography.Text type="secondary" key={link.id}>
                  {link.title}
                </Typography.Text>
              ))}
            </Space>
          </Card>
        );
      })}
      <Typography.Text strong>Карточки ДТ{active ? ' · ТС №' + (active.run_number ?? '—') : ''}</Typography.Text>
      {!cards.size && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
      {[...cards].map(([id, row]) => {
        const status = row.status as LogisticsStatus;
        return (
          <Card key={id} size="small">
            <Space direction="vertical" size={4}>
              <Space wrap>
                <Typography.Text strong>
                  Карточка №{rowText(row, 'shipment_number')} · {rowText(row, 'chinese_client_name')}
                </Typography.Text>
                {status && (
                  <Tag color={LOGISTICS_STATUS_COLORS[status]}>{LOGISTICS_STATUS_LABELS[status] ?? status}</Tag>
                )}
              </Space>
              {'invoice_number' in row && <div>Инвойс · {rowText(row, 'invoice_number')}</div>}
              {row.declaration_number ? (
                <div>ДТ · {rowText(row, 'declaration_number')}</div>
              ) : row.application_number ? (
                <div>ЗВ · {rowText(row, 'application_number')}</div>
              ) : null}
              <Space wrap>
                {vehicles
                  .filter((v) => v.shipmentIds.includes(id))
                  .map((v) => (
                    <Tag key={v.id}>ТС №{v.run_number ?? '—'}</Tag>
                  ))}
              </Space>
            </Space>
          </Card>
        );
      })}
    </Space>
  );
  return (
    <aside className="lc-workspace-sidebar" aria-label="Информация о процессе">
      <div className="lc-workspace-sidebar-heading">
        <Typography.Text strong>Процесс{trip?.number ? ' №' + trip.number : ''}</Typography.Text>
        <Button
          size="small"
          type="text"
          icon={<CloseOutlined />}
          aria-label="Закрыть краткую карточку"
          onClick={() => selectRun()}
        />
      </div>
      {trip && (
        <div className="lc-workspace-secondary">
          {vehicleCount(trip.runIds.length)} · {uniqueShipmentCount(trip.shipmentCount)}
        </div>
      )}
      {error ? (
        <Alert
          type="error"
          message="Не удалось загрузить процесс"
          action={<Button onClick={retry}>Повторить</Button>}
        />
      ) : !data ? (
        <Skeleton active />
      ) : (
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: 'overview', label: 'Состав', children: overview },
            {
              key: 'discussion',
              label: 'Обсуждение',
              children: <ScopedNativeBlock host={table} templateUid="lcwsrundiscussion" runId={group.id} />,
            },
            {
              key: 'history',
              label: 'История',
              children: <ScopedNativeBlock host={table} templateUid="lcwsrunhistorytable" runId={group.id} />,
            },
          ]}
        />
      )}
      <Button type="primary" block onClick={open} style={{ marginTop: token.margin }}>
        Редактировать процесс
      </Button>
    </aside>
  );
}
