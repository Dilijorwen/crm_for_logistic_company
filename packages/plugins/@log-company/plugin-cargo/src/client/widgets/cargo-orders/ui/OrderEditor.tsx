/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useRef, useState } from 'react';
import { CloseOutlined } from '@ant-design/icons';
import { DatePicker, useAPIClient, useApp } from '@nocobase/client';
import { Alert, Button, Card, Collapse, Flex, Form, Input, Select, Spin, Typography, theme } from 'antd';
import { CARGO_PURCHASE_RATE_SCALE, CARGO_STATUS_LABELS } from '../../../../contracts/cargo';
import { CargoSaveError, createOrder, Identifier, Order, OrderValues, updateOrder } from '../../../entities/cargo';
import { useCargoAccess, changedOrderValues } from '../model';
import {
  ChinaCost,
  decimalRule,
  GoodsFields,
  OrderBackButton,
  OrderLoadError,
  PaymentFields,
  required,
} from './OrderElements';
import { ReferenceSelect } from './ReferenceSelect';
import { ShipmentField } from './ShipmentField';
import { DecimalInput } from '@log-company/plugin-process-governance/client';
import './OrderEditor.css';

const fieldGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))',
  columnGap: 16,
};

export function OrderEditor({
  order,
  onSaved,
  onClose,
  inModal,
}: {
  inModal?: boolean;
  order?: Order;
  onSaved: (id: Identifier) => void;
  onClose?: () => void;
}) {
  const api = useAPIClient();
  const app = useApp();
  const { token } = theme.useToken();
  const [form] = Form.useForm<OrderValues>();
  const {
    canRead,
    canWrite: hasWriteAccess,
    canSave,
    loading,
    error: accessError,
    retry,
  } = useCargoAccess(order?.id, order?.canUpdate);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string>();
  const Docs = app.getComponent<{ orderId: string; clientId?: Identifier }>('CargoOrderDocuments', false);
  const show = (name: string) => (order ? canRead(name) : hasWriteAccess(name));
  const canWrite = (name: string) => !saving && hasWriteAccess(name);
  const dirtyFields = useRef(new Set<string>());
  const initialValues = order ?? { goods: [{ name: '', quantity: 1 }] };

  async function save(values: OrderValues) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setError(undefined);
    try {
      if (!order) {
        const created = await createOrder(api, { client_id: values.client_id, goods: values.goods });
        onSaved(created.id);
      } else {
        const patch = changedOrderValues(values, (field) => dirtyFields.current.has(field), hasWriteAccess);
        if (Object.keys(patch).length) await updateOrder(api, order, patch);
        onSaved(order.id);
      }
    } catch (error) {
      setError(
        error instanceof CargoSaveError
          ? error.message
          : 'Не удалось сохранить заказ. Проверьте значения и права доступа, затем повторите.',
      );
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  if (loading) return <Spin />;
  if (accessError) return <OrderLoadError retry={retry} onClose={onClose} />;
  if (!order && (!canSave || !hasWriteAccess('client_id') || !hasWriteAccess('goods'))) {
    return (
      <Alert
        type="info"
        message="Для создания заказа нужен доступ к заполнению полей «Клиент» и «Товары для расчёта»."
        action={onClose && <OrderBackButton onClose={onClose} />}
      />
    );
  }

  const money = (name: keyof OrderValues, label: string, precision = 2) =>
    show(name) && (
      <Form.Item
        name={name}
        label={label}
        rules={
          name === 'china_purchase_rate'
            ? [decimalRule, { pattern: /[1-9]/, message: 'Курс должен быть больше нуля' }]
            : [decimalRule]
        }
      >
        <DecimalInput preserveInvalidInput precision={precision} disabled={!canWrite(name)} style={{ width: '100%' }} />
      </Form.Item>
    );
  const hasIdentity = show('client_id') || (order && show('status'));
  const hasShipment = order && show('shipment_id');
  const hasBilling = ['billed_rub', 'billed_usd', 'upd_number', 'upd_date'].some(show);
  const hasExpenses = ['china_payment', 'china_currency', 'china_purchase_rate', 'russia_costs'].some(show);
  const goods = show('goods') && <GoodsFields editable={canWrite('goods')} />;
  const saveButton = canSave && (
    <Button type="primary" htmlType="button" onClick={() => form.submit()} loading={saving}>
      {order ? 'Сохранить заказ' : 'Создать заказ'}
    </Button>
  );

  return (
    <Form
      form={form}
      component="div"
      layout="vertical"
      className="cargo-order-editor"
      style={{ width: '100%', maxWidth: order ? undefined : 680, marginInline: 'auto' }}
      disabled={saving}
      initialValues={initialValues}
      scrollToFirstError
      onFinish={save}
      onValuesChange={(change: Partial<OrderValues>) => {
        for (const field of Object.keys(change)) dirtyFields.current.add(field);
        if ('china_currency' in change && canWrite('china_purchase_rate')) {
          form.setFieldValue('china_purchase_rate', null);
          dirtyFields.current.add('china_purchase_rate');
        }
      }}
    >
      <Flex vertical gap="middle">
        {(order || onClose) && (
          <Flex wrap align="center" justify="space-between" gap="small">
            <Flex align="center" gap="small">
              {onClose && <OrderBackButton disabled={saving} onClose={onClose} />}
              {order && !inModal && (
                <Typography.Title level={3} style={{ margin: 0 }}>
                  Заказ КГ-{order.id}
                </Typography.Title>
              )}
            </Flex>
            <Flex align="center" gap="small">
              {order && saveButton}
              {order && !inModal && onClose && (
                <Button
                  type="text"
                  icon={<CloseOutlined />}
                  aria-label="Закрыть заказ"
                  title="Закрыть заказ"
                  disabled={saving}
                  onClick={onClose}
                />
              )}
            </Flex>
          </Flex>
        )}
        {error && <Alert type="error" message={error} />}
        {(hasIdentity || hasShipment) && (
          <Card>
            {hasIdentity && (
              <div style={{ ...fieldGrid, maxWidth: 680 }}>
                {show('client_id') && (
                  <Form.Item name="client_id" label="Клиент" rules={[required]}>
                    <ReferenceSelect directory="russian_clients" disabled={!canWrite('client_id')} />
                  </Form.Item>
                )}
                {order && show('status') && (
                  <Form.Item name="status" label="Статус заказа" rules={[required]}>
                    <Select
                      disabled={!canWrite('status')}
                      options={Object.entries(CARGO_STATUS_LABELS).map(([value, label]) => ({ value, label }))}
                    />
                  </Form.Item>
                )}
              </div>
            )}
            {hasShipment && (
              <Form.Item noStyle name="shipment_id">
                <ShipmentField disabled={!canWrite('shipment_id')} />
              </Form.Item>
            )}
          </Card>
        )}
        {order ? (
          <div className="cargo-order-editor-columns" style={{ gap: token.margin }}>
            {(hasBilling || show('payments')) && (
              <Flex vertical gap="middle">
                {hasBilling && (
                  <Card title="Расчёты с клиентом">
                    <div style={fieldGrid}>
                      {money('billed_rub', 'Выставлено клиенту, ₽')}
                      {money('billed_usd', 'Выставлено клиенту, $')}
                    </div>
                    <div style={fieldGrid}>
                      {show('upd_number') && (
                        <Form.Item name="upd_number" label="Номер УПД">
                          <Input disabled={!canWrite('upd_number')} />
                        </Form.Item>
                      )}
                      {show('upd_date') && (
                        <Form.Item name="upd_date" label="Дата УПД">
                          <DatePicker
                            dateOnly
                            dateFormat="DD.MM.YYYY"
                            placeholder="ДД.ММ.ГГГГ"
                            disabled={!canWrite('upd_date')}
                            style={{ width: '100%' }}
                          />
                        </Form.Item>
                      )}
                    </div>
                  </Card>
                )}
                {show('payments') && <PaymentFields editable={canWrite('payments')} />}
              </Flex>
            )}
            {(hasExpenses || goods) && (
              <Flex vertical gap="middle">
                {hasExpenses && (
                  <Card title="Расходы">
                    <div style={fieldGrid}>
                      {money('china_payment', 'Оплата в КНР (без %)')}
                      {show('china_currency') && (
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
                      )}
                    </div>
                    <div style={fieldGrid}>
                      {money('china_purchase_rate', 'Курс покупки', CARGO_PURCHASE_RATE_SCALE)}
                      {money('russia_costs', 'Расходы в России, ₽')}
                    </div>
                    {show('china_payment') && show('china_purchase_rate') && show('china_currency') && <ChinaCost />}
                  </Card>
                )}
                {goods}
              </Flex>
            )}
          </div>
        ) : (
          <>
            {goods}
            <Flex justify="end">{saveButton}</Flex>
          </>
        )}
        {order && Docs && (
          <Collapse
            items={[
              {
                key: 'documents',
                label: 'Документы заказа',
                children: (
                  <Docs
                    orderId={String(order.id)}
                    clientId={canRead('client_id') ? order.client_id ?? order.client?.id : undefined}
                  />
                ),
              },
            ]}
          />
        )}
      </Flex>
    </Form>
  );
}
