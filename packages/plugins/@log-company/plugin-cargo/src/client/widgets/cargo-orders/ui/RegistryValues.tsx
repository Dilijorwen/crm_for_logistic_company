/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { CheckCircleOutlined } from '@ant-design/icons';
import { Tag, Typography } from 'antd';
import { formatDecimal } from '@log-company/plugin-process-governance/client';
import { CARGO_STATUS_LABELS, type CargoStatus } from '../../../../contracts/cargo';
import { paymentBalance, totalPayments, type Order } from '../../../entities/cargo';
import { statusColor } from './ProcessOrderForm';

export function orderDate(value?: string) {
  const date = value && new Date(value);
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString('ru-RU') : '—';
}

export function OrderStatus({ status }: { status?: CargoStatus }) {
  return status && CARGO_STATUS_LABELS[status] ? (
    <Tag color={statusColor[status]}>{CARGO_STATUS_LABELS[status]}</Tag>
  ) : (
    <>—</>
  );
}

export function orderBalance(order: Order) {
  const received = Array.isArray(order.payments) ? totalPayments(order.payments) : null;
  const balance = received === null ? null : paymentBalance(order.billed_rub, received);
  return { received, balance: balance?.amount === '0.00' && received === '0.00' ? null : balance };
}

export function OrderBalance({ order }: { order: Order }) {
  const { balance } = orderBalance(order);
  if (!balance) return <>—</>;
  if (balance.amount === '0.00')
    return (
      <Typography.Text type="success">
        <CheckCircleOutlined /> Оплачен
      </Typography.Text>
    );
  return (
    <>
      {balance.overpaid && 'Переплата '}
      {formatDecimal(balance.amount)}
    </>
  );
}
