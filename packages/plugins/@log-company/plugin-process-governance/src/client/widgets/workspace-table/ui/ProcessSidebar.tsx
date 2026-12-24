/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ArrowLeftOutlined, CloseOutlined, LinkOutlined } from '@ant-design/icons';
import { CargoCount } from './WorkspaceCargo';
import { Alert, Button, Card, Empty, Skeleton, Space, Tabs, Typography, theme } from 'antd';
import React from 'react';
import { formatDecimal, ProcessCardSummary } from '../../../shared/ui';
import { TRANSPORT_TYPE_LABELS, type TransportType } from '../../../../shared/transport';
import type { WorkspaceProcessVehicle, WorkspaceRow, WorkspaceTrip } from '../../../../shared/workspace';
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

function VehicleDetails({ row, trip, id }: { row: WorkspaceRow; trip: WorkspaceTrip; id: string }) {
  return (
    <Space direction="vertical" size={4} style={{ width: '100%' }}>
      {[
        ['departure_city_name', 'Город отправления'],
        ['manager_name', 'Менеджер'],
        ['manager_names', 'Дополнительный менеджер'],
        ['declarant_name', 'Декларант'],
        ['declarant_names', 'Дополнительный декларант'],
      ].map(
        ([field, label]) =>
          field in row &&
          (!field.endsWith('_names') || Boolean(row[field])) && (
            <div key={field}>
              <Typography.Text type="secondary">{label} · </Typography.Text>
              {rowText(row, field)}
            </div>
          ),
      )}
      {reexportLinks(trip, id).map((link) => (
        <Typography.Text type="secondary" key={link.id}>
          {link.title}
        </Typography.Text>
      ))}
    </Space>
  );
}

function amount(value: unknown, suffix = '') {
  const formatted = formatDecimal(typeof value === 'string' ? value.trim() : typeof value === 'number' ? value : null);
  return formatted ? formatted + suffix : '—';
}

interface OverviewProps {
  trip: WorkspaceTrip;
  rows: WorkspaceRow[];
  active?: WorkspaceProcessVehicle;
  onVehicle(id: string): void;
}

function Overview({ trip, rows, active, onVehicle }: OverviewProps) {
  const vehicles = trip.vehicles ?? [];
  const cards = new Map<string, WorkspaceRow>();
  const headers = new Map<string, WorkspaceRow>();
  for (const row of rows) {
    const ids = workspaceRecordIds(row.id);
    if (!ids) continue;
    headers.set(ids.runId, row);
    if (ids.shipmentId && (!active || active.id === ids.runId)) cards.set(ids.shipmentId, row);
  }
  const numberOf = (id: string) => trip.cardNumbers?.[id] ?? cards.get(id)?.process_card_number;
  const activeHeader = active && headers.get(active.id);
  const type = activeHeader?.transport_type ?? active?.transport_type;
  const transport = TRANSPORT_TYPE_LABELS[type as TransportType];
  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      {active ? (
        <>
          <Space align="center">
            {transportIcon(type)}
            <Typography.Text strong>{transport ? transport + ' перевозка' : 'Транспортное средство'}</Typography.Text>
          </Space>
          {activeHeader && <VehicleDetails row={activeHeader} trip={trip} id={active.id} />}
        </>
      ) : (
        <>
          <Typography.Text strong>Транспортные средства</Typography.Text>
          {vehicles.map((vehicle) => {
            const row = headers.get(vehicle.id);
            if (!row) return null;
            const plate = vehicle.registration_number || rowText(row, 'registration_number', 'ТС');
            return (
              <Card size="small" key={vehicle.id}>
                <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                  <Button
                    type="link"
                    size="small"
                    icon={transportIcon(row.transport_type)}
                    aria-label={'Краткая карточка ТС · ' + plate}
                    onClick={() => onVehicle(vehicle.id)}
                  >
                    {plate}
                  </Button>
                  <span className="lc-workspace-secondary">{uniqueShipmentCount(vehicle.shipmentIds.length)}</span>
                </Space>
                <VehicleDetails row={row} trip={trip} id={vehicle.id} />
              </Card>
            );
          })}
        </>
      )}
      <Typography.Text strong>Карточки ДТ · {cards.size}</Typography.Text>
      {!cards.size && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Карточек ДТ пока нет" />}
      {[...cards]
        .sort(([a], [b]) => (numberOf(a) ?? Infinity) - (numberOf(b) ?? Infinity))
        .map(([id, row]) => {
          const owners = vehicles.filter((vehicle) => vehicle.shipmentIds.includes(id));
          const peers = owners.filter((vehicle) => vehicle.id !== active?.id);
          return (
            <Card key={id} size="small">
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                <ProcessCardSummary
                  processCardNumber={numberOf(id)}
                  chineseClientName={rowText(row, 'chinese_client_name', '')}
                  status={row.status}
                  invoiceNumber={'invoice_number' in row ? rowText(row, 'invoice_number') : undefined}
                  declarationNumber={rowText(row, 'declaration_number', '')}
                  applicationNumber={
                    'application_number' in row ? rowText(row, 'application_number', '').trim() || '—' : undefined
                  }
                />
                {'invoice_value' in row && <div>Стоимость по инвойсу · {amount(row.invoice_value)}</div>}
                {'customs_payments_amount' in row && (
                  <div>Таможенные платежи · {amount(row.customs_payments_amount, ' ₽')}</div>
                )}
                <CargoCount shipmentId={id} runId={active?.id ?? owners[0]?.id} compact />
                {peers.length > 0 && (
                  <Space wrap size="small">
                    {owners.length > 1 && (
                      <Typography.Text>
                        <LinkOutlined aria-hidden /> Общая
                      </Typography.Text>
                    )}
                    {peers.map((peer) => (
                      <Button size="small" key={peer.id} onClick={() => onVehicle(peer.id)}>
                        {peer.registration_number || 'ТС'}
                      </Button>
                    ))}
                  </Space>
                )}
              </Space>
            </Card>
          );
        })}
    </Space>
  );
}

export function ProcessSidebar({ group }: { group: WorkspaceRunGroup }) {
  const { token } = theme.useToken();
  const { table, selectRun, selectedView, overviewRequest } = useWorkspaceTable();
  const { data, error, retry } = useWorkspaceProcess(table, group.id, true);
  const trip = data?.trip ?? group.trip;
  const target = overviewRequest?.target ?? (selectedView === 'vehicle' ? group.id : undefined);
  const active = trip?.vehicles?.find((vehicle) => vehicle.id === target);
  const title = 'Процесс' + (trip?.number ? ' №' + trip.number : '');
  const open = () => openWorkspaceRun(table, active?.id ?? trip?.runIds[0] ?? group.id);
  const overview = data && (
    <Overview {...data} active={active} onVehicle={(id) => selectRun(group.id, 'vehicle', id)} />
  );
  return (
    <aside
      className="lc-workspace-sidebar"
      aria-label={active ? 'Информация о ТС' : 'Информация о процессе'}
      style={{ minWidth: 0, overflowWrap: 'anywhere' }}
    >
      <div className="lc-workspace-sidebar-heading" style={{ marginBottom: token.marginSM }}>
        {active ? (
          <Button
            type="link"
            size="small"
            icon={<ArrowLeftOutlined aria-hidden />}
            onClick={() => selectRun(group.id, 'process')}
          >
            {title}
          </Button>
        ) : (
          <div>
            <Typography.Text strong>{title}</Typography.Text>
            {trip && (
              <div className="lc-workspace-secondary">
                {vehicleCount(trip.runIds.length)} · {uniqueShipmentCount(trip.shipmentCount)}
              </div>
            )}
          </div>
        )}
        <Button
          size="small"
          type="text"
          icon={<CloseOutlined />}
          aria-label="Закрыть краткую карточку"
          onClick={() => selectRun()}
        />
      </div>
      {error ? (
        <Alert
          type="error"
          message="Не удалось загрузить процесс"
          action={<Button onClick={retry}>Повторить</Button>}
        />
      ) : !data ? (
        <Skeleton active />
      ) : active ? (
        overview
      ) : (
        <Tabs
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
