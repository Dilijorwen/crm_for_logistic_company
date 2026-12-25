/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Button, Card, Descriptions, Flex, Form, Tag, Typography } from 'antd';
import { FileTextOutlined, InboxOutlined } from '@ant-design/icons';
import { formatDecimal, ShipmentStatus, type CargoCardDetails } from '@log-company/plugin-process-governance/client';
import type { Order } from '../../../entities/cargo';
import { CARGO_STATUS_LABELS, type CargoStatus } from '../../../../contracts/cargo';
import { OrderDetails } from './OrderDetails';
import { GoodsFields, Rubles } from './OrderElements';
import { ProcessPayments } from './ProcessPayments';

export const statusColor: Record<CargoStatus, string> = {
  calculation: 'gold',
  approval: 'purple',
  china_warehouse: 'cyan',
  transit: 'blue',
  russia_warehouse: 'geekblue',
  issued: 'green',
};

interface ProcessOrderFormProps {
  order?: Order;
  card?: CargoCardDetails;
  identity: React.ReactNode;
  createAction?: React.ReactNode;
  clientName?: string;
  documents: React.ReactNode;
  saveButton: React.ReactNode;
  canWrite(field: string): boolean;
  show(field: string): boolean;
  onClose?(): void;
  saving: boolean;
}

type CardFields = Pick<
  CargoCardDetails,
  'declaration' | 'application' | 'customsPayments' | 'invoiceValue' | 'invoice'
> & {
  vehicles?: string[];
  status?: string;
  importerName?: string;
};

export function CardData({ card }: { card: CardFields }) {
  return (
    <Descriptions size="small" layout="vertical" colon={false} column={{ xs: 1, sm: 2, lg: card.importerName ? 3 : 4 }}>
      <Descriptions.Item label={!card.declaration && card.application ? 'Номер ЗВ' : 'Номер ДТ'}>
        {card.declaration || card.application || '—'}
      </Descriptions.Item>
      <Descriptions.Item label="Дата выпуска ДТ">—</Descriptions.Item>
      <Descriptions.Item label="Таможенные платежи">
        <Rubles value={card.customsPayments} />
      </Descriptions.Item>
      <Descriptions.Item label="Инвойс ДТ">{formatDecimal(card.invoiceValue) || '—'}</Descriptions.Item>
      <Descriptions.Item label="Номер инвойса">{card.invoice || '—'}</Descriptions.Item>
      {card.status && (
        <Descriptions.Item label="Статус ДТ">
          <ShipmentStatus status={card.status} />
        </Descriptions.Item>
      )}
      <Descriptions.Item label="Курс выпуска ($)">—</Descriptions.Item>
      <Descriptions.Item label="Курс выпуска (¥)">—</Descriptions.Item>
      {card.vehicles && <Descriptions.Item label="ТС">{card.vehicles.join(' · ') || '—'}</Descriptions.Item>}
      {card.importerName && <Descriptions.Item label="Импортёр">{card.importerName}</Descriptions.Item>}
    </Descriptions>
  );
}

export function ProcessOrderForm({
  order,
  card,
  identity,
  documents,
  show,
  canWrite,
  saveButton,
  onClose,
  saving,
  createAction,
  clientName,
}: ProcessOrderFormProps) {
  const status: CargoStatus | undefined = Form.useWatch('status');
  const goods = show('goods') && <GoodsFields inline editable={canWrite('goods')} />;
  if (!order)
    return (
      <Flex vertical gap="small">
        {identity}
        {goods}
        <Flex justify="end" wrap gap="small">
          <Button onClick={onClose} disabled={saving}>
            Отмена
          </Button>
          {saveButton}
        </Flex>
      </Flex>
    );
  const name = show('client_id') && clientName;
  return (
    <Flex vertical gap="middle">
      <Card
        size="small"
        title={
          <Flex align="center" gap="small" wrap>
            <InboxOutlined />
            КГ-{order.id}
            {name ? ' — ' + name : ''}
            {show('status') && status && <Tag color={statusColor[status]}>{CARGO_STATUS_LABELS[status]}</Tag>}
          </Flex>
        }
        extra={
          (createAction || saveButton) && (
            <Flex align="center" justify="end" gap="small" wrap>
              {createAction}
              {saveButton}
            </Flex>
          )
        }
      >
        {identity}
        {goods && (
          <>
            <Typography.Title level={5}>Товары для расчёта</Typography.Title>
            {goods}
          </>
        )}
      </Card>
      <OrderDetails show={show} canWrite={canWrite} inline />
      {show('payments') && <ProcessPayments editable={canWrite('payments')} showBilling={show('billed_rub')} />}
      {card && show('shipment_id') && (
        <Card
          size="small"
          title={
            <Flex align="center" gap="small">
              <FileTextOutlined />
              Данные из карточки ДТ
            </Flex>
          }
        >
          <CardData card={card} />
        </Card>
      )}
      {documents}
    </Flex>
  );
}
