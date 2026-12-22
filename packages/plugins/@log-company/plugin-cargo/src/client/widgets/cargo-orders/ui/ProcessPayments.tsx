/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { Button, Card, Flex, Form, Table, Typography } from 'antd';
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useAPIClient, useRequest } from '@nocobase/client';
import { isCargoIdentifier, type CargoPayment } from '../../../../contracts/cargo';
import { paymentBalance, directoryNames, totalPayments, type OrderValues } from '../../../entities/cargo';
import { PaymentInputs, Rubles, decimalRule } from './OrderElements';

export function ProcessPayments({ editable, showBilling }: { editable: boolean; showBilling: boolean }) {
  const form = Form.useFormInstance<OrderValues>();
  const payments: CargoPayment[] = Form.useWatch('payments', form) ?? form.getFieldValue('payments') ?? [];
  const billed = Form.useWatch('billed_rub', form);
  const api = useAPIClient();
  const ids = [...new Set(payments.map((p) => String(p?.company_id)).filter(isCargoIdentifier))].sort().join(',');
  const names = useRequest<Map<string, string>>(() => directoryNames(api, 'our_companies', ids ? ids.split(',') : []), {
    refreshDeps: [ids],
  });
  const [edit, setEdit] = useState<{ index: number; original?: CargoPayment }>();
  const total = totalPayments(payments.filter((p) => p?.amount != null && decimalRule.pattern.test(String(p.amount))));
  const balance = showBilling ? paymentBalance(billed, total) : null;
  async function finish(index: number) {
    try {
      await form.validateFields([['payments', index]], { recursive: true });
      setEdit(undefined);
    } catch (error) {
      if (!error || typeof error !== 'object' || !('errorFields' in error)) throw error;
    }
  }
  return (
    <Form.List name="payments">
      {(fields, { add, remove }) => {
        const active = edit && fields[edit.index];
        const rows = fields
          .filter((f) => f.name !== active?.name)
          .map((f) => ({ ...payments[f.name], index: f.name, key: f.key }));
        return (
          <Card
            size="small"
            title="Поступления от клиента"
            extra={
              editable &&
              !active && (
                <Button
                  icon={<PlusOutlined />}
                  onClick={() => {
                    setEdit({ index: fields.length });
                    add({});
                  }}
                >
                  Поступление
                </Button>
              )
            }
          >
            {names.error && (
              <Button type="link" onClick={names.refresh}>
                Повторить загрузку компаний
              </Button>
            )}
            {rows.length > 0 ? (
              <Table
                size="small"
                pagination={false}
                scroll={{ x: 630 }}
                dataSource={rows}
                columns={[
                  { title: 'Дата', dataIndex: 'date', render: (date: string) => date?.split('-').reverse().join('.') },
                  { title: '№ ПП', dataIndex: 'number' },
                  {
                    title: 'Получатель',
                    dataIndex: 'company_id',
                    render: (id: string) => names.data?.get(String(id)) ?? '—',
                  },
                  { title: 'Описание', dataIndex: 'description' },
                  {
                    title: 'Сумма',
                    align: 'right',
                    dataIndex: 'amount',
                    render: (value: string) => <Rubles value={value} />,
                  },
                  ...(editable
                    ? [
                        {
                          title: '',
                          width: 36,
                          render: (_: unknown, row: { index: number; number: string }) => (
                            <Button
                              type="text"
                              disabled={!!edit}
                              aria-label={'Изменить поступление №' + row.number}
                              icon={<EditOutlined />}
                              onClick={() => setEdit({ index: row.index, original: { ...payments[row.index] } })}
                            />
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            ) : (
              !active && <Typography.Text type="secondary">Поступлений пока нет</Typography.Text>
            )}
            {active && edit && (
              <div>
                <Typography.Title level={5}>
                  {edit.original ? 'Поступление №' + edit.original.number : 'Новое поступление'}
                </Typography.Title>
                <PaymentInputs index={active.name} editable={editable} />
                <Flex gap="small" wrap justify="end">
                  {edit.original && (
                    <Button
                      danger
                      onClick={() => {
                        remove(edit.index);
                        setEdit(undefined);
                      }}
                    >
                      Убрать
                    </Button>
                  )}
                  <Button
                    onClick={() => {
                      if (edit.original) form.setFieldValue(['payments', edit.index], edit.original);
                      else remove(edit.index);
                      setEdit(undefined);
                    }}
                  >
                    Отмена
                  </Button>
                  <Button type="primary" onClick={() => finish(edit.index)}>
                    {edit.original ? 'Готово' : 'Добавить поступление'}
                  </Button>
                </Flex>
              </div>
            )}
            <Flex gap="large" wrap style={{ marginTop: 12 }}>
              <Flex vertical>
                <Typography.Text type="secondary">Поступило</Typography.Text>
                <strong>
                  <Rubles value={total} />
                </strong>
              </Flex>
              {showBilling && (
                <Flex vertical>
                  <Typography.Text type="secondary">
                    {balance?.overpaid ? 'Переплата' : 'Осталось получить'}
                  </Typography.Text>
                  <strong>
                    <Rubles value={balance?.amount} />
                  </strong>
                </Flex>
              )}
            </Flex>
          </Card>
        );
      }}
    </Form.List>
  );
}
