/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { FieldModel } from '@nocobase/client';
import {
  ClientProcessTable,
  openWorkspaceShipment,
  ShipmentStatus,
} from '@log-company/plugin-process-governance/client';
import { Alert, App, Button, Flex, Skeleton, Space, Table, Tag, Typography, theme } from 'antd';
import { CARGO_STATUS_LABELS, isCargoIdentifier } from '../../../../contracts/cargo';
import type { DetachedShipment, DirectoryOrder } from '../../../entities/cargo';
import { useDirectoryLinks } from '../useDirectoryLinks';
import { OrderDialog } from './OrderDialog';

interface LinkProps {
  host: FieldModel;
  value?: unknown;
  previewClientId?: string;
  orders: boolean;
}

function creationDate(value?: string) {
  const date = value && new Date(value);
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString('ru-RU') : '—';
}

export function ClientProcessLinks({ host, value, orders, previewClientId }: LinkProps) {
  const { token } = theme.useToken();
  const readOnly = previewClientId !== undefined;
  const { message } = App.useApp();
  const [orderId, setOrderId] = useState<string>();
  const close = () => setOrderId(undefined);
  const { loading, error, links, refresh } = useDirectoryLinks(host, value, orders, previewClientId);
  async function openCard(id: string) {
    try {
      await openWorkspaceShipment(host, '', id);
    } catch {
      message.error('Не удалось открыть карточку ДТ');
    }
  }
  function orderButton(order: DirectoryOrder) {
    if (readOnly) return <span key={order.id}>КГ-{order.id}</span>;
    return (
      <Button type="link" size="small" key={order.id} onClick={() => setOrderId(String(order.id))}>
        КГ-{order.id}
      </Button>
    );
  }
  function renderOrders(shipmentId: string) {
    return (
      <Space wrap size={readOnly ? 8 : 0}>
        {links?.byShipment.get(shipmentId)?.map(orderButton)}
      </Space>
    );
  }
  function orderList(title: string, records: DirectoryOrder[]) {
    if (!records.length) return null;
    return (
      <Flex vertical gap="small">
        <Typography.Text strong style={{ fontSize: token.fontSizeLG }}>
          {title}
        </Typography.Text>
        {records.map((order) => (
          <Space key={order.id}>
            {orderButton(order)}
            {CARGO_STATUS_LABELS[order.status] && <Tag>{CARGO_STATUS_LABELS[order.status]}</Tag>}
          </Space>
        ))}
      </Flex>
    );
  }
  const detachedTitle = 'Карточки ДТ без привязки';
  return (
    <Flex
      vertical
      className="lc-client-links"
      gap="middle"
      style={{ minWidth: 0, width: '100%', whiteSpace: 'normal' }}
    >
      <style>{`
        .lc-client-links .ant-table-container{border:1px solid ${token.colorBorderSecondary};border-radius:${token.borderRadiusLG}px;overflow:hidden}
        .lc-client-links table{font-variant-numeric:tabular-nums;font-size:13px}
        .lc-client-links .ant-table-thead>tr>th.ant-table-cell{font-weight:500;color:${token.colorTextSecondary};background:${token.colorFillQuaternary}}
        .lc-client-links .ant-table-thead>tr>th.ant-table-cell:before{display:none}
        .lc-client-links td.lc-workspace-vehicle,.lc-client-links td.lc-workspace-trip{border-inline-end:1px solid ${token.colorBorderSecondary}}
        .lc-client-links .ant-table-tbody>tr:last-child>td.ant-table-cell{border-bottom:0}
        .lc-client-links .ant-table-tbody>tr>td.ant-table-cell{overflow-wrap:anywhere}
        .lc-client-links .ant-table-tbody button{font-size:13px}
      `}</style>
      {loading ? (
        <Skeleton active title={false} paragraph={{ rows: 3 }} aria-label="Загрузка процессов" />
      ) : error ? (
        <Alert
          type="error"
          message="Не удалось загрузить связи клиента"
          action={
            <Button size="small" onClick={refresh}>
              Повторить
            </Button>
          }
        />
      ) : links?.rows.length ? (
        <ClientProcessTable
          host={host}
          readOnly={readOnly}
          rows={links.rows}
          trips={links.trips}
          renderOrders={orders ? renderOrders : undefined}
        />
      ) : (
        <Typography.Text type="secondary">
          {links?.restricted || links?.unavailable.length ? 'Нет доступных процессов' : 'Нет связанных процессов'}
        </Typography.Text>
      )}
      {links?.restricted && <Alert type="warning" message="Часть связей клиента недоступна" />}
      {!!links?.detached.length && (
        <Flex vertical gap="small">
          <Space>
            <Typography.Text strong style={{ fontSize: token.fontSizeLG }}>
              {detachedTitle}
            </Typography.Text>
            <Typography.Text type="secondary">{links.detached.length}</Typography.Text>
          </Space>
          <Table<DetachedShipment>
            size="small"
            aria-label={detachedTitle}
            rowKey="id"
            dataSource={links.detached}
            pagination={{ hideOnSinglePage: true, pageSize: 10, showSizeChanger: false }}
            scroll={{ x: orders ? 420 : 296 }}
            columns={[
              {
                title: 'Инвойс',
                dataIndex: 'invoice_number',
                render: (_, card) => {
                  const invoice = card.invoice_number?.trim() || 'Без инвойса';
                  if (readOnly) return invoice;
                  return (
                    <Button
                      type="link"
                      size="small"
                      style={{ whiteSpace: 'normal', height: 'auto', maxWidth: '100%', overflowWrap: 'anywhere' }}
                      aria-label={'Открыть карточку ДТ · ' + invoice}
                      onClick={() => openCard(String(card.id))}
                    >
                      {invoice}
                    </Button>
                  );
                },
              },
              ...(orders
                ? [
                    {
                      title: 'Номер заказа',
                      dataIndex: 'id',
                      render: (id: string | number) => renderOrders(String(id)),
                    },
                  ]
                : []),
              { title: 'Создана', dataIndex: 'createdAt', width: 108, render: creationDate },
              {
                title: 'Статус ДТ',
                dataIndex: 'status',
                width: 104,
                render: (status) => <ShipmentStatus status={status} />,
              },
            ]}
          />
        </Flex>
      )}
      {links && orderList('Заказы без привязки', links.unassigned)}
      {links && orderList('Заказы без доступного процесса', links.unavailable)}
      {!readOnly && orderId && <OrderDialog editor={{ id: orderId }} onSaved={close} onClose={close} />}
    </Flex>
  );
}

export class ClientProcessPreviewModel extends FieldModel {
  render() {
    const id = this.context.record?.id ?? this.context.view?.inputArgs?.filterByTk;
    if (!isCargoIdentifier(id)) return null;
    return (
      <ClientProcessLinks
        key={String(id)}
        host={this}
        previewClientId={String(id)}
        orders={this.props.orders === true}
      />
    );
  }
}
ClientProcessPreviewModel.define({ label: 'Процессы клиента (просмотр)' });

export class ClientProcessLinksFieldModel extends FieldModel {
  disableTitleField = true;

  render() {
    return (
      <ClientProcessLinks
        key={String(this.context.record?.id)}
        host={this}
        value={this.props.value}
        orders={this.props.orders === true}
      />
    );
  }
}
ClientProcessLinksFieldModel.define({ label: 'Процессы клиента' });
