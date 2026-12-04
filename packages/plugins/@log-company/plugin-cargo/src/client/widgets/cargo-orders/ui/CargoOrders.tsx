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
import { Alert, App, Button, Empty, Modal, Space, Spin, Table, Tag, Typography } from 'antd';
import { CARGO_STATUS_LABELS } from '../../../../contracts/cargo';
import { Identifier, listOrders, Order, Page, totalPayments } from '../../../entities/cargo';
import { useCargoAccess } from '../model';
import { OrderEditor } from './OrderEditor';
import { CargoAccessError, Rubles } from './OrderElements';
import { SavedOrder } from './SavedOrder';

function OrderList({ shipmentId, access }: { shipmentId?: Identifier; access: ReturnType<typeof useCargoAccess> }) {
  const api = useAPIClient();
  const { message } = App.useApp();
  const { canSave, canRead, canWrite } = access;
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ id?: Identifier } | null>(null);
  const result = useRequest<Page<Order>>(() => listOrders(api, page, shipmentId), { refreshDeps: [page, shipmentId] });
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
    if (editor?.id == null) {
      setEditor({ id });
      if (page !== 1) setPage(1);
      else result.refresh();
      message.success('Заказ создан');
    } else {
      setEditor(null);
      result.refresh();
      message.success('Заказ сохранён');
    }
  }

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Space align="center" wrap>
        <Typography.Title level={5} style={{ margin: 0 }}>
          Заказы карго
        </Typography.Title>
        {shipmentId === undefined && canSave && canWrite('goods') && canWrite('client_id') && (
          <Button type="primary" onClick={() => setEditor({})}>
            Создать заказ
          </Button>
        )}
      </Space>
      {result.error ? (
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
            total: result.data?.meta.count ?? 0,
            onChange: setPage,
            showSizeChanger: false,
            hideOnSinglePage: true,
          }}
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
            <SavedOrder key={String(editor.id)} id={editor.id} onSaved={onSaved} />
          ) : (
            <OrderEditor onSaved={onSaved} />
          )}
        </Modal>
      )}
    </Space>
  );
}

export function CargoOrders({ shipmentId }: { shipmentId?: Identifier }) {
  const access = useCargoAccess();
  if (access.loading) return <Spin />;
  if (access.error) return <CargoAccessError retry={access.retry} />;
  if (shipmentId !== undefined && !access.canRead('shipment_id')) return null;
  if (!access.canList) return shipmentId === undefined ? <Empty description="Нет доступа к заказам карго" /> : null;
  return <OrderList key={shipmentId ?? 'all'} shipmentId={shipmentId} access={access} />;
}
export function CargoShipmentOrders({ shipmentId }: React.PropsWithChildren<{ shipmentId?: Identifier }>) {
  return shipmentId != null ? <CargoOrders shipmentId={shipmentId} /> : null;
}
