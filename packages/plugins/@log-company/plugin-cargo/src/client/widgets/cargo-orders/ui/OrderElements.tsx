/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { DatePicker } from '@nocobase/client';
import { ArrowLeftOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Flex, Form, Input, InputNumber, Typography, theme } from 'antd';
import type { CargoPayment } from '../../../../contracts/cargo';
import { calculateChinaCost, totalPayments } from '../../../entities/cargo';
import { DecimalInput, formatDecimal } from '@log-company/plugin-process-governance/client';
import { ReferenceSelect } from './ReferenceSelect';

export const required = { required: true, message: 'Заполните поле' };
export const decimalRule = { pattern: /^\d+(?:\.\d+)?$/, message: 'Введите неотрицательное число' };
export function OrderBackButton({ onClose, disabled }: { onClose: () => void; disabled?: boolean }) {
  return (
    <Button type="text" disabled={disabled} icon={<ArrowLeftOutlined aria-hidden />} onClick={onClose}>
      Назад
    </Button>
  );
}

export function OrderLoadError({
  message = 'Не удалось проверить права на заказы карго',
  onClose,
  retry,
}: {
  message?: string;
  onClose?: () => void;
  retry?: () => void;
}) {
  return (
    <Alert
      type="error"
      message={message}
      action={
        <Flex gap="small" wrap>
          {onClose && <OrderBackButton onClose={onClose} />}
          {retry && <Button onClick={retry}>Повторить</Button>}
        </Flex>
      }
    />
  );
}
export function GoodsFields({ editable }: { editable: boolean }) {
  return (
    <Card title="Товары для расчёта">
      <Form.List name="goods">
        {(fields, { add, remove }) => (
          <>
            {fields.map((field, index) => (
              <Flex key={field.key} wrap align="start" gap="small">
                <Form.Item
                  name={[field.name, 'name']}
                  label="Товар"
                  rules={[{ ...required, whitespace: true }]}
                  style={{ flex: '1 1 124px', minWidth: 0, marginBottom: 12 }}
                >
                  <Input disabled={!editable} />
                </Form.Item>
                <Form.Item
                  name={[field.name, 'quantity']}
                  label="Кол-во, шт."
                  rules={[required]}
                  style={{ flex: '0 1 112px', marginBottom: 12 }}
                >
                  <InputNumber min={1} precision={0} disabled={!editable} style={{ width: '100%' }} />
                </Form.Item>
                {editable && fields.length > 1 && (
                  <Form.Item label=" " colon={false} style={{ marginBottom: 12 }}>
                    <Button
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      aria-label={'Убрать товар ' + (index + 1)}
                      onClick={() => remove(field.name)}
                    />
                  </Form.Item>
                )}
              </Flex>
            ))}
            {editable && (
              <Button icon={<PlusOutlined />} onClick={() => add({ name: '', quantity: 1 })}>
                Добавить товар
              </Button>
            )}
          </>
        )}
      </Form.List>
    </Card>
  );
}

export function Rubles({ value }: { value?: string | null }) {
  if (value == null) return <>—</>;
  return <>{formatDecimal(value)} ₽</>;
}

export function ChinaCost() {
  const { token } = theme.useToken();
  const amount = Form.useWatch('china_payment');
  const rate = Form.useWatch('china_purchase_rate');
  const currency = Form.useWatch('china_currency');
  return (
    <Flex
      wrap
      align="center"
      justify="space-between"
      gap="small"
      style={{ background: token.colorFillQuaternary, padding: token.paddingSM, borderRadius: token.borderRadius }}
    >
      <Typography.Text>Расход на оплату в КНР</Typography.Text>
      <Typography.Text strong>
        <Rubles
          value={
            currency && decimalRule.pattern.test(amount) && decimalRule.pattern.test(rate)
              ? calculateChinaCost(amount, rate)
              : null
          }
        />
      </Typography.Text>
    </Flex>
  );
}

export function PaymentFields({ editable }: { editable: boolean }) {
  const payments: (CargoPayment | undefined)[] = Form.useWatch('payments') ?? [];
  const amounts = payments.filter((payment): payment is CargoPayment => !!payment?.amount);
  return (
    <Card
      title="Поступления от клиента"
      extra={
        amounts.length > 0 &&
        amounts.every(({ amount }) => decimalRule.pattern.test(String(amount))) && (
          <Typography.Text strong>
            <Rubles value={totalPayments(amounts)} />
          </Typography.Text>
        )
      }
    >
      <Form.List name="payments">
        {(fields, { add, remove }) => (
          <Flex vertical align="stretch" gap="small">
            {!fields.length && <Typography.Text type="secondary">Поступлений пока нет</Typography.Text>}
            {fields.map((field, index) => (
              <Card
                key={field.key}
                size="small"
                title={'Платёж ' + (index + 1)}
                extra={
                  editable && (
                    <Button
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      aria-label={'Убрать платёж ' + (index + 1)}
                      onClick={() => remove(field.name)}
                    />
                  )
                }
              >
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 130px), 1fr))',
                    columnGap: 12,
                  }}
                >
                  <Form.Item name={[field.name, 'date']} label="Дата платежа" rules={[required]}>
                    <DatePicker
                      dateOnly
                      dateFormat="DD.MM.YYYY"
                      placeholder="ДД.ММ.ГГГГ"
                      disabled={!editable}
                      style={{ width: '100%' }}
                    />
                  </Form.Item>
                  <Form.Item name={[field.name, 'number']} label="№ ПП" rules={[{ ...required, whitespace: true }]}>
                    <Input disabled={!editable} />
                  </Form.Item>
                  <Form.Item
                    name={[field.name, 'amount']}
                    label="Сумма, ₽"
                    rules={[required, decimalRule, { pattern: /[1-9]/, message: 'Сумма должна быть больше нуля' }]}
                  >
                    <DecimalInput preserveInvalidInput style={{ width: '100%' }} precision={2} disabled={!editable} />
                  </Form.Item>
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
                    columnGap: 12,
                  }}
                >
                  <Form.Item name={[field.name, 'company_id']} label="Компания-получатель" rules={[required]}>
                    <ReferenceSelect directory="our_companies" disabled={!editable} />
                  </Form.Item>
                  <Form.Item name={[field.name, 'description']} label="Описание платежа">
                    <Input disabled={!editable} />
                  </Form.Item>
                </div>
              </Card>
            ))}
            {editable && (
              <Button icon={<PlusOutlined />} style={{ alignSelf: 'start' }} onClick={() => add({})}>
                Добавить поступление
              </Button>
            )}
          </Flex>
        )}
      </Form.List>
    </Card>
  );
}
