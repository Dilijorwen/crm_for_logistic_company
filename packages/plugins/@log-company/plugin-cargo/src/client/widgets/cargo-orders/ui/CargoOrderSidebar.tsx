/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { CloseOutlined, LinkOutlined, PlusOutlined } from '@ant-design/icons';
import { Button, Flex, Typography, theme } from 'antd';
import type { Order } from '../../../entities/cargo';
import { CargoTransport, type CargoTransportProps } from './CargoTransport';
import { Rubles } from './OrderElements';
import { OrderBalance, orderBalance, OrderStatus } from './RegistryValues';

interface CargoOrderSidebarProps extends CargoTransportProps {
  order: Order;
  canRead(field: string): boolean;
  onClose(): void;
  onOpen(): void;
  onLink?(): void;
  onCreateProcess?(): void;
}

function SummaryLine({ label, children }: React.PropsWithChildren<{ label: string }>) {
  return (
    <Flex justify="space-between" align="baseline" gap="small">
      <Typography.Text type="secondary">{label}</Typography.Text>
      <strong style={{ textAlign: 'end', flexShrink: 0, maxWidth: '60%' }}>{children}</strong>
    </Flex>
  );
}

function PaymentsSummary({ order }: { order: Order }) {
  const { token } = theme.useToken();
  const { received, balance } = orderBalance(order);
  if (order.billed_rub === undefined && received === null) return null;
  return (
    <Flex vertical gap="small" style={{ fontVariantNumeric: 'tabular-nums' }}>
      <Typography.Text strong>Расчёты с клиентом</Typography.Text>
      {order.billed_rub !== undefined && (
        <SummaryLine label="Выставлено">
          <Rubles value={order.billed_rub} />
        </SummaryLine>
      )}
      {received !== null && (
        <SummaryLine label="Поступило">
          <Rubles value={received} />
        </SummaryLine>
      )}
      {balance && (
        <Flex
          align="baseline"
          justify="space-between"
          wrap
          gap="small"
          style={{ borderTop: '1px solid ' + token.colorSplit, paddingTop: token.paddingSM }}
        >
          <strong>{balance.overpaid ? 'Переплата' : 'К оплате'}</strong>
          {balance.amount === '0.00' ? (
            <OrderBalance order={order} />
          ) : (
            <strong
              style={{
                color: balance.overpaid ? token.colorSuccessText : token.colorWarningText,
                fontSize: token.fontSizeLG,
              }}
            >
              <Rubles value={balance.amount} />
            </strong>
          )}
        </Flex>
      )}
    </Flex>
  );
}

export function CargoOrderSidebar({
  order,
  canRead,
  host,
  transport,
  transportLoading,
  onClose,
  onOpen,
  onLink,
  onCreateProcess,
}: CargoOrderSidebarProps) {
  const { token } = theme.useToken();
  const section = {
    padding: token.paddingSM,
    border: '1px solid ' + token.colorBorderSecondary,
    borderRadius: token.borderRadiusLG,
    marginBottom: token.marginSM,
  };
  const name = canRead('client_id') && order.client?.name;
  const status = canRead('status') && order.status;
  const goods = canRead('goods') ? order.goods : undefined;
  return (
    <aside className="lc-workspace-sidebar" aria-label={'Заказ КГ-' + order.id}>
      <div className="lc-workspace-sidebar-heading">
        <Typography.Text strong>Заказ КГ-{order.id}</Typography.Text>
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined />}
          aria-label="Закрыть краткую карточку заказа"
          onClick={onClose}
        />
      </div>
      {(name || status || !!goods?.length) && (
        <Flex vertical gap="small" style={section}>
          <Flex wrap gap="small" align="center" justify="space-between">
            {name && <Typography.Text strong>{name}</Typography.Text>}
            {status && <OrderStatus status={status} />}
          </Flex>
          {goods?.map((item, index) => (
            <SummaryLine key={index} label={item.name}>
              {item.quantity.toLocaleString('ru-RU')} шт.
            </SummaryLine>
          ))}
        </Flex>
      )}
      {canRead('shipment_id') && order.shipment_id !== undefined && (
        <Flex vertical gap="small" style={section}>
          <CargoTransport details host={host} order={order} transport={transport} transportLoading={transportLoading} />
          {order.shipment_id === null && (
            <>
              {onLink && (
                <Button icon={<LinkOutlined />} onClick={onLink}>
                  Привязать к карточке ДТ
                </Button>
              )}
              {onCreateProcess && (
                <Button icon={<PlusOutlined />} onClick={onCreateProcess}>
                  Создать процесс
                </Button>
              )}
            </>
          )}
        </Flex>
      )}
      <Flex vertical gap="middle">
        <PaymentsSummary
          order={{
            ...order,
            billed_rub: canRead('billed_rub') ? order.billed_rub : undefined,
            payments: canRead('payments') ? order.payments : undefined,
          }}
        />
        <Button type="primary" block onClick={onOpen}>
          Открыть заказ
        </Button>
      </Flex>
    </aside>
  );
}
