/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DownOutlined, PlusOutlined } from '@ant-design/icons';
import type { WorkspaceCargoDraft } from '@log-company/plugin-process-governance/client';
import { useAPIClient, useApp, useRequest } from '@nocobase/client';
import { Alert, App, Button, Dropdown, Flex, Input, Modal, Table, Tag, Typography, type TableColumnsType } from 'antd';
import React, { useRef, useState } from 'react';
import { CARGO_ORDER_BINDING_LIMIT, CARGO_STATUS_LABELS, isCargoIdentifier } from '../../../../contracts/cargo';
import { bindCargoOrders, CargoSaveError, listUnboundOrders, type Order, type Page } from '../../../entities/cargo';
import { CARGO_ORDERS_CHANGED, type useCargoAccess } from '../model';

interface MenuProps {
  access: ReturnType<typeof useCargoAccess>;
  shipmentId?: string;
  draft?: WorkspaceCargoDraft;
  disabled?: boolean;
  onCreate?(): void;
  onSaving?(saving: boolean): void;
}

export function CargoOrderMenu(props: MenuProps) {
  const { access, disabled, onCreate, draft } = props;
  const [choosing, setChoosing] = useState(false);
  if (!onCreate && !access.canBind) return null;
  const full = draft && draft.orderIds.length + draft.orders.length >= CARGO_ORDER_BINDING_LIMIT;
  return (
    <>
      <Dropdown
        trigger={['click']}
        disabled={disabled || full}
        menu={{
          items: [
            { key: 'create', label: 'Создать новый заказ', disabled: !onCreate },
            { key: 'bind', label: 'Привязать существующие заказы', disabled: !access.canBind },
          ],
          onClick: ({ key }) => (key === 'create' ? onCreate?.() : setChoosing(true)),
        }}
      >
        <Button
          type="primary"
          ghost
          aria-label="Добавить заказ карго"
          icon={<PlusOutlined />}
          disabled={disabled || full}
        >
          Добавить заказ карго <DownOutlined />
        </Button>
      </Dropdown>
      {choosing && access.canBind && <OrderPicker {...props} onClose={() => setChoosing(false)} />}
    </>
  );
}

function OrderPicker({ access, shipmentId, draft, onSaving, onClose }: MenuProps & { onClose(): void }) {
  const api = useAPIClient();
  const { flowEngine } = useApp();
  const { message } = App.useApp();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const client = access.canRead('client_id');
  const status = access.canRead('status');
  const limit = CARGO_ORDER_BINDING_LIMIT - (draft ? draft.orderIds.length + draft.orders.length : 0);
  const result = useRequest<Page<Order>>(() => listUnboundOrders(api, page, search, { client, status }), {
    refreshDeps: [page, search, client, status],
  });
  const columns: TableColumnsType<Order> = [{ title: 'Номер заказа', key: 'id', render: (_, row) => 'КГ-' + row.id }];
  if (client) columns.push({ title: 'Клиент', key: 'client', render: (_, row) => row.client?.name ?? '—' });
  if (status)
    columns.push({
      title: 'Статус',
      key: 'status',
      render: (_, row) => row.status && <Tag>{CARGO_STATUS_LABELS[row.status]}</Tag>,
    });
  async function bind() {
    if (pending.current || !selected.length || selected.length > limit || !access.canBind) return;
    if (draft) {
      draft.onChange([...new Set([...draft.orderIds, ...selected])], draft.orders);
      onClose();
      return;
    }
    if (!shipmentId) return;
    pending.current = true;
    setSaving(true);
    onSaving?.(true);
    setError(undefined);
    try {
      await bindCargoOrders(api, shipmentId, selected);
      flowEngine.emitter.emit(CARGO_ORDERS_CHANGED);
      message.success('Привязано заказов: ' + selected.length);
      onClose();
    } catch (reason) {
      setError(reason instanceof CargoSaveError ? reason.message : 'Не удалось привязать заказы. Повторите попытку.');
    } finally {
      pending.current = false;
      setSaving(false);
      onSaving?.(false);
    }
  }
  return (
    <Modal
      open
      title="Привязать существующие заказы"
      width={720}
      onCancel={onClose}
      onOk={bind}
      okText={draft ? 'Добавить к карточке ДТ' : 'Привязать'}
      okButtonProps={{ disabled: !selected.length || selected.length > limit || result.loading || !!result.error }}
      confirmLoading={saving}
      cancelText="Отмена"
      cancelButtonProps={{ disabled: saving }}
      closable={!saving}
      maskClosable={!saving}
      keyboard={!saving}
    >
      <Flex vertical gap="small">
        <Input.Search
          allowClear
          disabled={saving}
          placeholder={client ? 'Номер заказа или клиент' : 'Номер заказа'}
          aria-label="Поиск свободных заказов"
          onSearch={(value) => {
            setPage(1);
            setSearch(value.trim());
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            event.stopPropagation();
          }}
        />
        {error && (
          <Alert
            type="error"
            message={error}
            action={
              <Button
                onClick={() => {
                  setSelected([]);
                  setError(undefined);
                  result.refresh();
                }}
              >
                Обновить
              </Button>
            }
          />
        )}
        {result.error ? (
          <Alert
            type="error"
            message="Не удалось загрузить заказы"
            action={<Button onClick={result.refresh}>Повторить</Button>}
          />
        ) : (
          <Table<Order>
            size="small"
            rowKey={(row) => String(row.id)}
            scroll={{ x: 'max-content', y: '45vh' }}
            loading={result.loading}
            locale={{ emptyText: 'Свободных заказов не найдено' }}
            columns={columns}
            dataSource={result.data?.data ?? []}
            rowSelection={{
              preserveSelectedRowKeys: true,
              selectedRowKeys: selected,
              onChange: (keys) => {
                setSelected(keys.map(String));
                setError(undefined);
              },
              getCheckboxProps: (row) => ({
                'aria-label': 'КГ-' + row.id,
                disabled:
                  saving ||
                  result.loading ||
                  !isCargoIdentifier(row.id) ||
                  row.shipment_id != null ||
                  draft?.orderIds.includes(String(row.id)) ||
                  row.canUpdate === false,
              }),
            }}
            pagination={{
              current: page,
              pageSize: 20,
              total: result.data?.meta.count ?? 0,
              onChange: setPage,
              showSizeChanger: false,
              hideOnSinglePage: true,
              disabled: saving,
            }}
          />
        )}
        <Typography.Text type={selected.length > limit ? 'danger' : 'secondary'} role="status">
          Выбрано заказов: {selected.length} из {limit}
        </Typography.Text>
        {draft && <Typography.Text type="secondary">Заказы будут привязаны при сохранении ТС.</Typography.Text>}
      </Flex>
    </Modal>
  );
}
