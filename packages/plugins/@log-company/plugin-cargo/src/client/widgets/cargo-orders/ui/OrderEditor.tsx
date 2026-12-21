/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { CloseOutlined } from '@ant-design/icons';
import { useApp } from '@nocobase/client';
import { Alert, Button, Card, Collapse, Flex, Form, Select, Spin, Typography } from 'antd';
import { CARGO_STATUS_LABELS } from '../../../../contracts/cargo';
import type { Identifier, Order } from '../../../entities/cargo';
import { useOrderForm } from '../useOrderForm';
import { OrderDetails } from './OrderDetails';
import { GoodsFields, OrderBackButton, OrderLoadError, required } from './OrderElements';
import { ReferenceSelect } from './ReferenceSelect';
import { ShipmentField } from './ShipmentField';
import './OrderEditor.css';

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
  const app = useApp();
  const { form, canRead, canWrite, canSave, show, loading, accessError, retry, saving, error, save, onValuesChange } =
    useOrderForm(order, onSaved);
  const Docs = app.getComponent<{ orderId: string; clientId?: Identifier }>('CargoOrderDocuments', false);
  const initialValues = order ?? { goods: [{ name: '', quantity: 1 }] };

  if (loading) return <Spin />;
  if (accessError) return <OrderLoadError retry={retry} onClose={onClose} />;
  if (!order && (!canSave || !show('client_id') || !show('goods'))) {
    return (
      <Alert
        type="info"
        message="Для создания заказа нужен доступ к заполнению полей «Клиент» и «Товары для расчёта»."
        action={onClose && <OrderBackButton onClose={onClose} />}
      />
    );
  }

  const hasIdentity = show('client_id') || (order && show('status'));
  const hasShipment = order && show('shipment_id');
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
      onValuesChange={onValuesChange}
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
              <div className="cargo-order-editor-field-grid" style={{ maxWidth: 680 }}>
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
          <OrderDetails show={show} canWrite={canWrite} />
        ) : (
          <>
            {show('goods') && <GoodsFields editable={canWrite('goods')} />}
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
