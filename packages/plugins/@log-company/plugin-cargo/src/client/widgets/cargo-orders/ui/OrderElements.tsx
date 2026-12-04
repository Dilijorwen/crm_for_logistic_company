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
import { Alert, Button, Card, Col, Form, Input, InputNumber, Row, Space, Typography } from 'antd';
import type { CargoPayment } from '../../../../contracts/cargo';
import { calculateChinaCost, totalPayments } from '../../../entities/cargo';
import { ReferenceSelect } from './ReferenceSelect';

export const required = { required: true, message: 'Заполните поле' };
export function CargoAccessError({ retry }: { retry: () => void }) {
  return (
    <Alert
      type="error"
      message="Не удалось проверить права на заказы карго"
      action={<Button onClick={retry}>Повторить</Button>}
    />
  );
}
export function GoodsFields({ editable }: { editable: boolean }) {
  return (
    <Card size="small" title="Товары для расчёта">
      <Form.List name="goods">
        {(fields, { add, remove }) => (
          <>
            {fields.map((field, index) => (
              <Row key={field.key} gutter={12} align="middle">
                <Col xs={24} md={13}>
                  <Form.Item name={[field.name, 'name']} label="Товар" rules={[{ ...required, whitespace: true }]}>
                    <Input disabled={!editable} />
                  </Form.Item>
                </Col>
                <Col xs={16} md={7}>
                  <Form.Item name={[field.name, 'quantity']} label="Количество, шт." rules={[required]}>
                    <InputNumber min={1} precision={0} disabled={!editable} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                {editable && fields.length > 1 && (
                  <Col>
                    <Button type="link" aria-label={'Убрать товар ' + (index + 1)} onClick={() => remove(field.name)}>
                      Убрать
                    </Button>
                  </Col>
                )}
              </Row>
            ))}
            {editable && <Button onClick={() => add({ name: '', quantity: 1 })}>Добавить товар</Button>}
          </>
        )}
      </Form.List>
    </Card>
  );
}

export function Rubles({ value }: { value?: string | null }) {
  if (value == null) return <>—</>;
  const [whole, fraction = '00'] = value.split('.');
  return (
    <>
      {BigInt(whole).toLocaleString('ru-RU')},{fraction.padEnd(2, '0')} ₽
    </>
  );
}

export function ChinaCost() {
  const amount = Form.useWatch('china_payment');
  const rate = Form.useWatch('china_purchase_rate');
  const currency = Form.useWatch('china_currency');
  return (
    <Typography.Text>
      Расход на оплату в КНР{' '}
      <strong>
        <Rubles value={currency && calculateChinaCost(amount, rate)} />
      </strong>
    </Typography.Text>
  );
}

export function PaymentFields({ editable }: { editable: boolean }) {
  const payments: (CargoPayment | undefined)[] = Form.useWatch('payments') ?? [];
  const amounts = payments.filter((payment): payment is CargoPayment => !!payment?.amount);
  return (
    <Card size="small" title="Поступления от клиента" extra={<Rubles value={totalPayments(amounts)} />}>
      <Form.List name="payments">
        {(fields, { add, remove }) => (
          <Space direction="vertical" style={{ width: '100%' }}>
            {fields.map((field, index) => (
              <Card
                key={field.key}
                size="small"
                title={'Платёж ' + (index + 1)}
                extra={
                  editable && (
                    <Button type="link" aria-label={'Убрать платёж ' + (index + 1)} onClick={() => remove(field.name)}>
                      Убрать
                    </Button>
                  )
                }
              >
                <Row gutter={12}>
                  <Col xs={24} md={8}>
                    <Form.Item name={[field.name, 'date']} label="Дата платежа" rules={[required]}>
                      <DatePicker
                        dateOnly
                        dateFormat="DD.MM.YYYY"
                        placeholder="ДД.ММ.ГГГГ"
                        disabled={!editable}
                        style={{ width: '100%' }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={8}>
                    <Form.Item name={[field.name, 'number']} label="№ ПП" rules={[{ ...required, whitespace: true }]}>
                      <Input disabled={!editable} />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={8}>
                    <Form.Item name={[field.name, 'amount']} label="Сумма, ₽" rules={[required]}>
                      <InputNumber style={{ width: '100%' }} stringMode min="0.01" precision={2} disabled={!editable} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name={[field.name, 'company_id']} label="Компания-получатель" rules={[required]}>
                      <ReferenceSelect directory="our_companies" disabled={!editable} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name={[field.name, 'description']} label="Описание платежа">
                      <Input disabled={!editable} />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
            ))}
            {editable && <Button onClick={() => add({})}>Добавить поступление</Button>}
            {!editable && !fields.length && <Typography.Text type="secondary">Поступлений пока нет</Typography.Text>}
          </Space>
        )}
      </Form.List>
    </Card>
  );
}
