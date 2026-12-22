/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ArrowLeftOutlined, CloseOutlined, InboxOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Empty, Flex, List, Spin, Tag, Tooltip, Typography } from 'antd';
import React, { useEffect } from 'react';
import { workspaceRecordIds } from '../../../shared/lib';
import { useWorkspaceCargo } from '../../../shared/ui';
import { openWorkspaceRun } from '../../../features/workspace-actions';
import { useWorkspaceTable } from '../model/WorkspaceTableContext';
import type { WorkspaceRunGroup } from '../model/workspaceGroups';

export function CargoHeading() {
  const cargo = useWorkspaceCargo();
  return (
    <Flex align="center" justify="center" gap={4}>
      Карго
      {cargo?.loading && <Spin size="small" />}
      {cargo?.retry && (
        <Tooltip title="Не удалось загрузить заказы. Повторить">
          <Button
            type="text"
            size="small"
            aria-label="Повторить загрузку карго"
            icon={<ReloadOutlined />}
            onClick={cargo.retry}
          />
        </Tooltip>
      )}
    </Flex>
  );
}

export function CargoCount({ shipmentId, runId, compact }: { shipmentId: string; runId?: string; compact?: boolean }) {
  const cargo = useWorkspaceCargo();
  const state = useWorkspaceTable();
  if (!cargo) return null;
  const orders = cargo.byShipment.get(shipmentId);
  if (!orders?.length) {
    if (compact || cargo.loading) return null;
    return <Typography.Text type="secondary">{cargo.retry ? '…' : '—'}</Typography.Text>;
  }
  const title = orders.map((order) => order.label).join(' · ');
  const selected = state.selectedView === 'cargo' && state.overviewRequest?.target === shipmentId;
  return (
    <Tooltip title={title}>
      <Button
        size="small"
        type={selected ? 'primary' : 'link'}
        style={{ maxWidth: '100%' }}
        icon={<InboxOutlined />}
        aria-label={'Заказы карго · ' + title}
        aria-expanded={selected}
        onClick={(event) => {
          event.stopPropagation();
          if (selected) state.selectRun();
          else state.selectRun(compact ? state.selectedRunId : runId, 'cargo', shipmentId);
        }}
      >
        {compact ? 'Карго · ' : ''}
        {orders.length}
      </Button>
    </Tooltip>
  );
}

export function CargoSidebar({ group, shipmentId }: { group: WorkspaceRunGroup; shipmentId: string }) {
  const { selectRun, table, groups } = useWorkspaceTable();
  const cargo = useWorkspaceCargo();
  const orders = cargo?.byShipment.get(shipmentId);
  const rowFor = (vehicle: WorkspaceRunGroup) =>
    vehicle.shipments.find((row) => workspaceRecordIds(row.id)?.shipmentId === shipmentId);
  const row =
    rowFor(group) ??
    groups
      .filter((item) => item.trip === group.trip)
      .map(rowFor)
      .find(Boolean);
  const number = group.trip?.cardNumbers?.[shipmentId] ?? row?.process_card_number;
  const owner =
    workspaceRecordIds(row?.id)?.runId ??
    group.trip?.vehicles?.find((vehicle) => vehicle.shipmentIds.includes(shipmentId))?.id;
  useEffect(() => {
    if (!cargo) selectRun(undefined);
  }, [cargo, selectRun]);
  if (!cargo) return null;
  return (
    <aside className="lc-workspace-sidebar" aria-label="Заказы карго">
      <Flex vertical gap="small">
        <div className="lc-workspace-sidebar-heading">
          <Button type="link" size="small" icon={<ArrowLeftOutlined />} onClick={() => selectRun(group.id)}>
            Процесс{group.trip?.number ? ' №' + group.trip.number : ''}
          </Button>
          <Button
            type="text"
            size="small"
            aria-label="Закрыть"
            icon={<CloseOutlined />}
            onClick={() => selectRun(undefined)}
          />
        </div>
        <Typography.Text strong>Заказы карго{number ? ' · Карточка №' + number : ''}</Typography.Text>
        {typeof row?.chinese_client_name === 'string' && row.chinese_client_name && (
          <Typography.Text type="secondary">{row.chinese_client_name}</Typography.Text>
        )}
        {cargo.retry ? (
          <Alert
            type="warning"
            message="Не удалось загрузить заказы"
            action={<Button onClick={cargo.retry}>Повторить</Button>}
          />
        ) : (
          <List
            loading={cargo.loading}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
            dataSource={orders ? [...orders] : []}
            rowKey="id"
            renderItem={(order) => (
              <List.Item>
                <Flex wrap gap="small" align="center">
                  <Button
                    type="link"
                    style={{
                      whiteSpace: 'normal',
                      textAlign: 'left',
                      overflowWrap: 'anywhere',
                      height: 'auto',
                      padding: 0,
                    }}
                    onClick={() => cargo.open(order.id)}
                  >
                    {order.label}
                  </Button>
                  {order.status && <Tag>{order.status}</Tag>}
                </Flex>
              </List.Item>
            )}
          />
        )}
        {owner && (
          <Button type="primary" block onClick={() => openWorkspaceRun(table, owner, owner + ':' + shipmentId)}>
            Редактировать процесс
          </Button>
        )}
      </Flex>
    </aside>
  );
}
