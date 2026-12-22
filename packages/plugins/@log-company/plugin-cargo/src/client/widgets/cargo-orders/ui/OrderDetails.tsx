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
import { Card, Flex, Form, Input, Select, theme } from 'antd';
import { DecimalInput } from '@log-company/plugin-process-governance/client';
import { CARGO_PURCHASE_RATE_SCALE } from '../../../../contracts/cargo';
import type { OrderValues } from '../../../entities/cargo';
import { ChinaCost, decimalRule, GoodsFields, PaymentFields } from './OrderElements';

interface OrderDetailsProps {
  inline?: boolean;
  show: (field: string) => boolean;
  canWrite: (field: string) => boolean;
}

export function OrderDetails({ show, canWrite, inline }: OrderDetailsProps) {
  const { token } = theme.useToken();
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
  const hasBilling = ['billed_rub', 'billed_usd', 'upd_number', 'upd_date'].some(show);
  const hasExpenses = ['china_payment', 'china_currency', 'china_purchase_rate', 'russia_costs'].some(show);
  const goods = !inline && show('goods') && <GoodsFields editable={canWrite('goods')} />;

  return (
    <div className="cargo-order-editor-columns" style={{ gap: token.margin }}>
      {(hasBilling || (!inline && show('payments'))) && (
        <Flex vertical gap="middle">
          {hasBilling && (
            <Card title="Расчёты с клиентом">
              <div className="cargo-order-editor-field-grid">
                {money('billed_rub', 'Выставлено клиенту, ₽')}
                {money('billed_usd', 'Выставлено клиенту, $')}
              </div>
              <div className="cargo-order-editor-field-grid">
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
          {!inline && show('payments') && <PaymentFields editable={canWrite('payments')} />}
        </Flex>
      )}
      {(hasExpenses || goods) && (
        <Flex vertical gap="middle">
          {hasExpenses && (
            <Card title="Расходы">
              <div className="cargo-order-editor-field-grid">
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
              <div className="cargo-order-editor-field-grid">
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
  );
}
