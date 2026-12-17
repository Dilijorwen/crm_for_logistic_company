/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { useAPIClient, useRequest } from '@nocobase/client';
import { Alert, App, Button, Collapse, Empty, Modal, Space, Spin, Table, Tag, Typography, theme } from 'antd';
import { CARGO_STATUS_LABELS } from '../../../../contracts/cargo';
import { Identifier, listOrders, Order, Page, totalPayments } from '../../../entities/cargo';
import { useCargoAccess } from '../model';
import { OrderEditor } from './OrderEditor';
import { OrderLoadError, Rubles } from './OrderElements';
import { SavedOrder } from './SavedOrder';

interface CargoOrdersProps {
  shipmentId?: Identifier;
  onOrderSaved?: () => void;
}

function OrderList({
  shipmentId,
  onOrderSaved,
  access,
}: CargoOrdersProps & { access: ReturnType<typeof useCargoAccess> }) {
  const api = useAPIClient();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const { canSave, canRead, canWrite } = access;
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ id?: Identifier } | null>(null);
  const result = useRequest<Page<Order>>(() => listOrders(api, page, shipmentId), {
    refreshDeps: [page, shipmentId],
    onSuccess: ({ data, meta }: Page<Order>) => {
      if (page > 1 && !data.length && meta.count > 0) setPage(1);
    },
  });
  const columns = [
    {
      title: 'Заказ',
      key: 'id',
      render: (_: unknown, order: Order) => (
        <Button type="link" onClick={() => setEditor({ id: order.id })}>
          КГ-{order.id}
        </Button>
      ),
    },
    ...(canRead('client_id')
      ? [{ title: 'Клиент', key: 'client', render: (_: unknown, order: Order) => order.client?.name ?? '—' }]
      : []),
    ...(canRead('status')
      ? [
          {
            title: 'Этап',
            key: 'status',
            render: (_: unknown, order: Order) => order.status && <Tag>{CARGO_STATUS_LABELS[order.status]}</Tag>,
          },
        ]
      : []),
    ...(shipmentId === undefined && canRead('shipment_id')
      ? [
          {
            title: 'Поставка',
            key: 'shipment',
            render: (_: unknown, order: Order) =>
              order.shipment?.shipment_number ? '№' + order.shipment.shipment_number : '—',
          },
        ]
      : []),
    ...(shipmentId === undefined && canRead('payments')
      ? [
          {
            title: 'Поступило',
            key: 'payments',
            render: (_: unknown, order: Order) => (
              <Rubles value={order.payments?.length ? totalPayments(order.payments) : null} />
            ),
          },
        ]
      : []),
  ];

  function onSaved(id: Identifier) {
    // Повторное открытие того же заказа создаёт другой экземпляр редактора.
    setEditor((current) => (current === editor ? (editor?.id == null ? { id } : null) : current));
    if (editor?.id == null) {
      if (page !== 1) setPage(1);
      else result.refresh();
      message.success('Заказ создан');
    } else {
      result.refresh();
      onOrderSaved?.();
      message.success('Заказ сохранён');
    }
  }

  const count = result.data?.meta.count ?? 0;
  if (shipmentId !== undefined && !result.error && !count) return null;

  const table = result.error ? (
    <Alert
      type="error"
      message="Не удалось загрузить заказы"
      action={<Button onClick={result.refresh}>Повторить</Button>}
    />
  ) : (
    <Table
      rowKey="id"
      size="small"
      loading={result.loading}
      dataSource={result.data?.data ?? []}
      columns={columns}
      scroll={{ x: 'max-content' }}
      pagination={{
        current: page,
        pageSize: 20,
        total: count,
        onChange: setPage,
        showSizeChanger: false,
        hideOnSinglePage: true,
      }}
    />
  );

  return (
    <>
      {shipmentId === undefined ? (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Space align="center" wrap>
            <Typography.Title level={5} style={{ margin: 0 }}>
              Заказы карго
            </Typography.Title>
            {canSave && canWrite('goods') && canWrite('client_id') && (
              <Button type="primary" onClick={() => setEditor({})}>
                Создать заказ
              </Button>
            )}
          </Space>
          {table}
        </Space>
      ) : result.error ? (
        table
      ) : (
        <Collapse
          style={{ marginBottom: token.marginSM, background: token.colorBgContainer }}
          items={[{ key: 'orders', label: 'Заказы карго · ' + count, children: table }]}
        />
      )}
      {editor && (
        <Modal
          open
          onCancel={() => setEditor(null)}
          title={editor.id != null ? 'Заказ КГ-' + editor.id : 'Новый заказ карго'}
          width="min(1200px, 96vw)"
          footer={null}
          maskClosable={false}
        >
          {editor.id != null ? (
            <SavedOrder
              key={String(editor.id)}
              id={editor.id}
              inModal
              onSaved={onSaved}
              onClose={() => setEditor(null)}
            />
          ) : (
            <OrderEditor onSaved={onSaved} onClose={() => setEditor(null)} />
          )}
        </Modal>
      )}
    </>
  );
}

export function CargoOrders({ shipmentId, onOrderSaved }: CargoOrdersProps) {
  const access = useCargoAccess();
  if (access.loading) return shipmentId === undefined ? <Spin /> : null;
  if (access.error) return <OrderLoadError retry={access.retry} />;
  if (shipmentId !== undefined && !access.canRead('shipment_id')) return null;
  if (!access.canList) return shipmentId === undefined ? <Empty description="Нет доступа к заказам карго" /> : null;
  return <OrderList key={shipmentId ?? 'all'} shipmentId={shipmentId} onOrderSaved={onOrderSaved} access={access} />;
}
export function CargoShipmentOrders({ shipmentId, onOrderSaved }: React.PropsWithChildren<CargoOrdersProps>) {
  return shipmentId != null ? <CargoOrders shipmentId={shipmentId} onOrderSaved={onOrderSaved} /> : null;
}
