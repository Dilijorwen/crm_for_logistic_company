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
import { WorkspaceEditorHeader, type CargoCardDetails } from '@log-company/plugin-process-governance/client';
import { Alert, Button, Card, Collapse, Flex, Form, Select, Spin, Popconfirm } from 'antd';
import { CARGO_STATUS_LABELS } from '../../../../contracts/cargo';
import type { Identifier, Order, OrderValues } from '../../../entities/cargo';
import { useOrderForm } from '../useOrderForm';
import { OrderDetails } from './OrderDetails';
import { GoodsFields, OrderBackButton, OrderLoadError, required } from './OrderElements';
import { ReferenceSelect } from './ReferenceSelect';
import { ShipmentField } from './ShipmentField';
import { ProcessOrderForm } from './ProcessOrderForm';
import './OrderEditor.css';

export function OrderEditor({
  order,
  shipmentId,
  onSaved,
  onDraftSave,
  onClose,
  fromRegistry,
  dialogTitle,
  inline,
  card,
  onDirty,
  onSaving,
  createAction,
  reload,
  draft,
}: {
  inline?: boolean;
  createAction?: React.ReactNode;
  reload?(): void;
  draft?: Partial<OrderValues>;
  card?: CargoCardDetails;
  onDirty?(values: Partial<OrderValues>): void;
  onSaving?(value: boolean): void;
  fromRegistry?: boolean;
  dialogTitle?: string;
  order?: Order;
  shipmentId?: Identifier;
  onClose?: () => void;
} & (
  | { onSaved(id: Identifier): void; onDraftSave?: never }
  | { onSaved?: never; onDraftSave(values: OrderValues): void; order?: never; shipmentId?: never; inline: true }
)) {
  const app = useApp();
  const formId = React.useId();
  const [clientName, setClientName] = React.useState<string>();
  const {
    form,
    canRead,
    canWrite,
    canSave,
    show,
    loading,
    accessError,
    retry,
    saving,
    error,
    conflict,
    save,
    onValuesChange,
  } = useOrderForm(order, onSaved, shipmentId, onSaving);
  const Docs = app.getComponent<{ orderId: string; clientId?: Identifier; inline?: boolean }>(
    'CargoOrderDocuments',
    false,
  );
  const initialValues = order ?? draft ?? { goods: [{ name: '', quantity: 1 }] };

  if (loading) return <Spin />;
  if (accessError) return <OrderLoadError retry={retry} onClose={onClose} />;
  if (!order && (shipmentId != null || onDraftSave) && !show('shipment_id')) {
    return (
      <Alert
        type="warning"
        message="Нет доступа к привязке заказа к карточке ДТ."
        action={onClose && <Button onClick={onClose}>Отмена</Button>}
      />
    );
  }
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
      {order
        ? inline
          ? 'Сохранить изменения'
          : 'Сохранить заказ'
        : onDraftSave
          ? 'Добавить к карточке ДТ'
          : 'Создать заказ'}
    </Button>
  );

  const documents = order && Docs && (
    <Docs
      orderId={String(order.id)}
      clientId={canRead('client_id') ? order.client_id ?? order.client?.id : undefined}
      inline={inline}
    />
  );
  const identity = hasIdentity && (
    <div className="cargo-order-editor-field-grid">
      {show('client_id') && (
        <Form.Item name="client_id" label="Клиент" rules={[required]}>
          <ReferenceSelect
            directory="russian_clients"
            disabled={!canWrite('client_id')}
            onLabelChange={inline ? setClientName : undefined}
          />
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
  );
  return (
    <Form
      name={inline ? 'cargo-' + formId : undefined}
      form={form}
      component="div"
      layout="vertical"
      className={`lc-editor-surface cargo-order-editor ${inline ? 'lc-process-order-editor' : 'lc-cargo-page'}`}
      style={{ width: '100%' }}
      disabled={saving}
      initialValues={initialValues}
      scrollToFirstError
      onFinish={onDraftSave ?? save}
      onValuesChange={(changed, values) => {
        onDirty?.(values);
        onValuesChange(changed);
      }}
    >
      {inline ? (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        >
          {error && (
            <Alert
              type="error"
              message={error}
              action={
                conflict &&
                reload && (
                  <Popconfirm
                    title="Загрузить заказ заново?"
                    description="Ваши несохранённые правки этого заказа будут потеряны."
                    okText="Загрузить"
                    cancelText="Отмена"
                    onConfirm={reload}
                  >
                    <Button>Загрузить актуальный заказ</Button>
                  </Popconfirm>
                )
              }
            />
          )}
          <ProcessOrderForm
            {...{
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
            }}
          />
        </div>
      ) : (
        <Flex vertical gap="middle">
          <WorkspaceEditorHeader
            label="Навигация по заказу"
            backLabel={fromRegistry ? 'К списку заказов' : 'Назад'}
            onBack={onClose}
            disabled={saving}
            title={dialogTitle ?? (order ? 'Заказ КГ-' + order.id : 'Новый заказ карго')}
            actions={
              <Flex align="center" gap="small">
                {saveButton}
                {order && !dialogTitle && !fromRegistry && onClose && (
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
            }
          />
          {error && <Alert type="error" message={error} />}
          {(hasIdentity || hasShipment) && (
            <Card>
              {identity}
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
            show('goods') && <GoodsFields editable={canWrite('goods')} />
          )}
          {order && Docs && (
            <Collapse
              items={[
                {
                  key: 'documents',
                  label: 'Документы заказа',
                  children: documents,
                },
              ]}
            />
          )}
        </Flex>
      )}
    </Form>
  );
}
