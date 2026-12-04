/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useRef, useState } from 'react';
import { DatePicker, useAPIClient, useApp } from '@nocobase/client';
import { Alert, Button, Card, Col, Descriptions, Form, Input, InputNumber, Row, Select, Space, Spin } from 'antd';
import { CARGO_STATUS_LABELS } from '../../../../contracts/cargo';
import { createOrder, Identifier, Order, OrderValues, updateOrder } from '../../../entities/cargo';
import { useCargoAccess, changedOrderValues } from '../model';
import { CargoAccessError, ChinaCost, GoodsFields, PaymentFields, required } from './OrderElements';
import { ReferenceSelect } from './ReferenceSelect';
import { ShipmentField } from './ShipmentField';

export function OrderEditor({ order, onSaved }: { order?: Order; onSaved: (id: Identifier) => void }) {
  const api = useAPIClient();
  const app = useApp();
  const [form] = Form.useForm<OrderValues>();
  const {
    canRead,
    canWrite,
    canSave,
    loading,
    error: accessError,
    retry,
  } = useCargoAccess(order?.id, order?.canUpdate);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState(false);
  const Docs = app.getComponent<{ orderId: string }>('CargoOrderDocuments', false);
  const show = (name: string) => (order ? canRead(name) : canWrite(name));
  const dirtyFields = useRef(new Set<string>());
  const initialValues = order ?? { goods: [{ name: '', quantity: 1 }] };

  async function save(values: OrderValues) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setError(false);
    try {
      if (!order) {
        const created = await createOrder(api, { client_id: values.client_id, goods: values.goods });
        onSaved(created.id);
      } else {
        const patch = changedOrderValues(values, (field) => dirtyFields.current.has(field), canWrite);
        if (Object.keys(patch).length) await updateOrder(api, order.id, patch);
        onSaved(order.id);
      }
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  if (loading) return <Spin />;
  if (accessError) return <CargoAccessError retry={retry} />;
  if (!order && (!canSave || !canWrite('client_id') || !canWrite('goods'))) {
    return (
      <Alert
        type="info"
        message="Для создания заказа нужен доступ к заполнению полей «Клиент» и «Товары для расчёта»."
      />
    );
  }

  const money = (name: keyof OrderValues, label: string, precision = 2) =>
    show(name) && (
      <Col xs={24} sm={12}>
        <Form.Item name={name} label={label}>
          <InputNumber
            stringMode
            min={name === 'china_purchase_rate' ? '0.00000001' : '0'}
            precision={precision}
            disabled={!canWrite(name)}
            style={{ width: '100%' }}
          />
        </Form.Item>
      </Col>
    );
  return (
    <Form
      form={form}
      layout="vertical"
      disabled={saving}
      initialValues={initialValues}
      onFinish={save}
      onValuesChange={(change: Partial<OrderValues>) => {
        for (const field of Object.keys(change)) dirtyFields.current.add(field);
        if ('china_currency' in change && canWrite('china_purchase_rate')) {
          form.setFieldValue('china_purchase_rate', null);
          dirtyFields.current.add('china_purchase_rate');
        }
      }}
    >
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        {error && (
          <Alert
            type="error"
            message="Не удалось сохранить заказ. Проверьте значения и права доступа, затем повторите."
          />
        )}
        <Row gutter={16}>
          {show('client_id') && (
            <Col xs={24} sm={12}>
              <Form.Item name="client_id" label="Клиент" rules={[required]}>
                <ReferenceSelect directory="russian_clients" disabled={!canWrite('client_id')} />
              </Form.Item>
            </Col>
          )}
          {order && show('status') && (
            <Col xs={24} sm={12}>
              <Form.Item name="status" label="Статус заказа" rules={[required]}>
                <Select
                  disabled={!canWrite('status')}
                  options={Object.entries(CARGO_STATUS_LABELS).map(([value, label]) => ({ value, label }))}
                />
              </Form.Item>
            </Col>
          )}
        </Row>
        {show('goods') && <GoodsFields editable={canWrite('goods')} />}
        {order && (
          <>
            <Row gutter={[16, 16]}>
              <Col xs={24} lg={12}>
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  <Card title="Расчёты с клиентом" size="small">
                    <Row gutter={12}>
                      {money('billed_rub', 'Выставлено клиенту, ₽')}
                      {money('billed_usd', 'Выставлено клиенту, $')}
                      {show('upd_number') && (
                        <Col xs={24} sm={12}>
                          <Form.Item name="upd_number" label="Номер УПД">
                            <Input disabled={!canWrite('upd_number')} />
                          </Form.Item>
                        </Col>
                      )}
                      {show('upd_date') && (
                        <Col xs={24} sm={12}>
                          <Form.Item name="upd_date" label="Дата УПД">
                            <DatePicker
                              dateOnly
                              dateFormat="DD.MM.YYYY"
                              placeholder="ДД.ММ.ГГГГ"
                              disabled={!canWrite('upd_date')}
                              style={{ width: '100%' }}
                            />
                          </Form.Item>
                        </Col>
                      )}
                    </Row>
                  </Card>
                  {show('payments') && <PaymentFields editable={canWrite('payments')} />}
                  {show('billed_rub') && show('russia_costs') && (
                    <Card size="small" title="Итоги">
                      <Descriptions size="small" column={1}>
                        <Descriptions.Item label="Итого наши расходы по поставке">
                          Ожидает расчёта эффективности
                        </Descriptions.Item>
                        <Descriptions.Item label="Эффективность">Формула пока не задана</Descriptions.Item>
                      </Descriptions>
                    </Card>
                  )}
                </Space>
              </Col>
              <Col xs={24} lg={12}>
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  <Card title="Расходы" size="small">
                    <Row gutter={12}>
                      {money('china_payment', 'Оплата в КНР (без %)')}
                      {show('china_currency') && (
                        <Col xs={24} sm={12}>
                          <Form.Item
                            name="china_currency"
                            label="Валюта оплаты в КНР"
                            dependencies={['china_payment', 'china_purchase_rate']}
                            rules={[
                              ({ getFieldValue }) => ({
                                required: ['china_payment', 'china_purchase_rate'].some((field) => {
                                  const value = getFieldValue(field);
                                  return value != null && value !== '';
                                }),
                                message: 'Выберите валюту',
                              }),
                            ]}
                          >
                            <Select
                              allowClear
                              disabled={!canWrite('china_currency')}
                              options={[
                                { value: 'USD', label: 'Доллары (USD)' },
                                { value: 'CNY', label: 'Юани (CNY)' },
                              ]}
                            />
                          </Form.Item>
                        </Col>
                      )}
                      {money('china_purchase_rate', 'Курс покупки', 8)}
                      {money('russia_costs', 'Расходы в России, ₽')}
                    </Row>
                    {show('china_payment') && show('china_purchase_rate') && show('china_currency') && <ChinaCost />}
                    {show('china_payment') && (
                      <Descriptions size="small" column={1}>
                        <Descriptions.Item label="Оплата китайцу за груз">Источник данных уточняется</Descriptions.Item>
                      </Descriptions>
                    )}
                  </Card>
                  {show('shipment_id') && (
                    <Form.Item noStyle name="shipment_id">
                      <ShipmentField disabled={!canWrite('shipment_id')} />
                    </Form.Item>
                  )}
                </Space>
              </Col>
            </Row>
          </>
        )}
        {canSave && (
          <Button type="primary" htmlType="submit" loading={saving}>
            {order ? 'Сохранить заказ' : 'Создать заказ'}
          </Button>
        )}
      </Space>
      {order && Docs && (
        <Card size="small" title="Документы заказа" style={{ marginTop: 16 }}>
          <Docs orderId={String(order.id)} />
        </Card>
      )}
    </Form>
  );
}
