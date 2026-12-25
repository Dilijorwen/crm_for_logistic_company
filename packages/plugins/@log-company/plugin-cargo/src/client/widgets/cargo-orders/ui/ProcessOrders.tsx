/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useRef } from 'react';
import { ArrowLeftOutlined, InboxOutlined, RightOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Flex, Table, Tag, Typography, theme } from 'antd';
import type { TableColumnsType } from 'antd';
import type {
  CargoCardDetails,
  WorkspaceCargoData,
  WorkspaceCargoOrder,
} from '@log-company/plugin-process-governance/client';
import type { Identifier } from '../../../entities/cargo';
import { SavedOrder } from './SavedOrder';

export function ProcessOrderList({
  data,
  shipmentId,
  creation,
  action,
  pendingCount = 0,
}: {
  data: WorkspaceCargoData;
  shipmentId?: string;
  creation?: React.ReactNode;
  action?: React.ReactNode;
  pendingCount?: number;
}) {
  const { token } = theme.useToken();
  const orders = shipmentId ? data.byShipment.get(shipmentId) ?? [] : [];
  const columns: TableColumnsType<WorkspaceCargoOrder> = [
    {
      title: 'Заказ и клиент',
      key: 'order',
      render: (_, order: WorkspaceCargoOrder) => (
        <Button
          type="link"
          style={{
            padding: 0,
            whiteSpace: 'normal',
            height: 'auto',
            textAlign: 'start',
            fontWeight: 600,
            overflowWrap: 'anywhere',
          }}
          onClick={(event) => {
            event.stopPropagation();
            data.open(order.id);
          }}
        >
          {order.label}
        </Button>
      ),
    },
  ];
  if (orders.some((o) => o.status))
    columns.push({
      key: 'status',
      title: 'Статус',
      render: (_, o: WorkspaceCargoOrder) => (o.status ? <Tag color={o.statusColor}>{o.status}</Tag> : '—'),
    });
  if (orders.some((o) => o.billed != null)) columns.push({ title: 'Выставлено', dataIndex: 'billed', align: 'right' });
  if (orders.some((o) => o.received != null))
    columns.push({ title: 'Получено', dataIndex: 'received', align: 'right' });
  columns.push({
    key: 'open',
    width: 28,
    render: () => <RightOutlined aria-hidden style={{ color: token.colorTextSecondary, fontSize: token.fontSize }} />,
  });
  return (
    <Card
      className="lc-process-orders"
      size="small"
      title={
        <Flex align="center" gap="small">
          <InboxOutlined style={{ color: token.colorPrimaryText }} />
          Заказы карго <Typography.Text type="secondary">{orders.length + pendingCount}</Typography.Text>
        </Flex>
      }
      extra={action}
      style={{ marginBottom: `var(--lc-section-gap, ${token.marginSM}px)`, minWidth: 0 }}
      styles={{ body: { padding: `var(--lc-inset, ${token.paddingSM}px)` } }}
    >
      {creation}
      {shipmentId && data.retry ? (
        <Alert
          type="warning"
          message="Не удалось загрузить заказы карго"
          action={<Button onClick={data.retry}>Повторить</Button>}
        />
      ) : (
        (!creation || orders.length > 0) && (
          <Table<WorkspaceCargoOrder>
            size="small"
            rowKey="id"
            loading={data.loading}
            dataSource={orders}
            columns={columns}
            pagination={false}
            onRow={(o) => ({
              onClick: () => data.open(o.id),
              style: { cursor: 'pointer', fontVariantNumeric: 'tabular-nums' },
            })}
          />
        )
      )}
    </Card>
  );
}

export interface InlineOrderProps {
  id: string;
  shipmentId: string;
  card?: CargoCardDetails;
  createAction?: React.ReactNode;
  saving: boolean;
  onClose(): void;
  onSaving(value: boolean): void;
  onDirty(): void;
  onSaved(id: Identifier): void;
}

export function InlineOrder(props: InlineOrderProps) {
  const { card, onClose, saving } = props;
  const { token } = theme.useToken();
  const context = useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    context.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return (
    <Flex vertical gap="small">
      <div ref={context}>
        <Flex
          className="lc-editor-surface"
          align="center"
          wrap
          gap="middle"
          style={{
            padding: `${token.paddingXS}px var(--lc-inset)`,
            background: token.colorBgContainer,
            borderRadius: token.borderRadiusLG,
            border: '1px solid ' + token.colorBorderSecondary,
          }}
        >
          <Button
            type="primary"
            ghost
            icon={<ArrowLeftOutlined />}
            onClick={onClose}
            disabled={saving}
            style={{ fontWeight: 600, background: token.colorPrimaryBg }}
          >
            Вернуться к ДТ и ТС
          </Button>
          {card && (
            <>
              <Typography.Text strong>{card.label}</Typography.Text>
              {card.invoice && <span>Инвойс {card.invoice}</span>}
              {card.declaration ? (
                <span>ДТ {card.declaration}</span>
              ) : (
                card.application && <span>ЗВ {card.application}</span>
              )}
              {card.vehicle && <strong style={{ marginInlineStart: 'auto' }}>{card.vehicle}</strong>}
            </>
          )}
        </Flex>
      </div>
      <SavedOrder
        createAction={props.createAction}
        id={props.id}
        inline
        expectedShipmentId={props.shipmentId}
        card={card}
        onSaved={props.onSaved}
        onSaving={props.onSaving}
        onDirty={props.onDirty}
      />
    </Flex>
  );
}
