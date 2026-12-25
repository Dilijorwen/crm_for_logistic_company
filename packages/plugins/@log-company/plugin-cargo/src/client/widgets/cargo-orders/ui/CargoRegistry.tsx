/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { WorkspaceEditorHeader, WorkspaceRegistryLayout } from '@log-company/plugin-process-governance/client';
import { CloseOutlined, LinkOutlined, PlusOutlined } from '@ant-design/icons';
import type { TableBlockModel } from '@nocobase/client';
import { observer } from '@nocobase/flow-engine';
import { Alert, Button, Card, Flex, Space, Tabs, Tag, Typography, theme } from 'antd';
import React from 'react';
import { CARGO_ORDER_BINDING_LIMIT } from '../../../../contracts/cargo';
import type { Identifier, Order } from '../../../entities/cargo';
import type { useCargoAccess } from '../model';
import { useCargoRegistry } from '../useCargoRegistry';
import { CargoCardPicker } from './CargoCardPicker';
import { CargoOrderSidebar } from './CargoOrderSidebar';
import { CargoRegistryTable } from './CargoRegistryTable';

interface Props {
  table: TableBlockModel;
  native: React.ReactElement;
  access: ReturnType<typeof useCargoAccess>;
}

function OrderLabels({ orders, clients = false }: { orders: Order[]; clients?: boolean }) {
  return (
    <Flex wrap gap={4} style={{ maxHeight: 100, overflowY: 'auto' }}>
      {orders.map((order) => (
        <Tag key={order.id} color="blue">
          КГ-{order.id}
          {clients && order.client?.name ? ' — ' + order.client.name : ''}
        </Tag>
      ))}
    </Flex>
  );
}

function Selection({ registry, create }: { registry: ReturnType<typeof useCargoRegistry>; create: boolean }) {
  const { token } = theme.useToken();
  const { selected } = registry;
  const tooMany = selected.length > CARGO_ORDER_BINDING_LIMIT;
  return (
    <Flex
      align="center"
      justify="space-between"
      wrap
      gap="small"
      style={{
        background: token.colorPrimaryBg,
        border: '1px solid ' + token.colorPrimaryBorder,
        borderRadius: token.borderRadiusLG,
        padding: token.paddingSM,
        marginBottom: token.marginSM,
      }}
    >
      <Flex align="center" wrap gap="small">
        <strong>Выбрано {selected.length}</strong>
        <OrderLabels orders={selected} />
        <Button
          type="text"
          size="small"
          aria-label="Снять выделение"
          icon={<CloseOutlined />}
          onClick={registry.clear}
        />
        {tooMany && (
          <Typography.Text type="warning">
            За один раз можно привязать до {CARGO_ORDER_BINDING_LIMIT} заказов.
          </Typography.Text>
        )}
      </Flex>
      <Space wrap>
        {create && (
          <Button disabled={tooMany} icon={<PlusOutlined />} onClick={() => registry.createProcess(selected)}>
            Создать процесс
          </Button>
        )}
        <Button type="primary" disabled={tooMany} icon={<LinkOutlined />} onClick={() => registry.link(selected)}>
          Привязать к ДТ
        </Button>
      </Space>
    </Flex>
  );
}

export const CargoRegistry = observer(({ table, native, access }: Props) => {
  const { token } = theme.useToken();
  const split = access.canRead('shipment_id');
  const registry = useCargoRegistry(table, split);
  const { current, linking, saving, isFree } = registry;
  function openOrder(id: Identifier) {
    const navigation = table.context.view?.navigation;
    if (!navigation) {
      table.context.message.error('Не удалось открыть карточку заказа.');
      return;
    }
    navigation.navigateTo({ viewUid: table.uid + 'colidvalue', filterByTk: String(id) });
  }
  const [toolbar, ...body] = React.Children.toArray(native.props.children);
  const tabs = (
    [
      { key: 'bound', label: 'С карточкой ДТ' },
      { key: 'free', label: 'Без карточки ДТ' },
    ] as const
  ).map(({ key, label }) => ({
    key,
    label: (
      <Space>
        {label}
        <Tag bordered={false} color={registry.tab === key ? 'blue' : undefined}>
          {registry.count(key) ?? '—'}
        </Tag>
      </Space>
    ),
  }));
  const canBind = isFree && access.canBind;
  const hasSelection = canBind && registry.selected.length > 0;
  const back = () => registry.link(undefined);
  const sidebar = current && (
    <CargoOrderSidebar
      order={current}
      canRead={access.canRead}
      host={table}
      transport={registry.transport?.get(String(current.shipment_id))}
      transportLoading={registry.transportLoading}
      onClose={() => registry.toggle()}
      onOpen={() => openOrder(current.id)}
      onLink={canBind ? () => registry.link([current]) : undefined}
      onCreateProcess={canBind && access.canCreateProcess ? () => registry.createProcess([current]) : undefined}
    />
  );
  return (
    <div className={linking ? 'lc-cargo-registry' : 'lc-cargo-registry lc-registry-content'} style={{ minWidth: 0 }}>
      <style>{`
        .lc-cargo-registry .lc-cargo-tools>div{flex-wrap:wrap}
        .lc-cargo-list .ant-table-tbody>tr>td{cursor:pointer;overflow-wrap:anywhere;white-space:normal}
        .lc-cargo-list .ant-table-tbody>tr>td>div{max-width:100%}
        .lc-cargo-list .ant-table-tbody .ant-tag{white-space:normal;margin-inline-end:0}
        .lc-cargo-list .ant-table-tbody>tr:has([data-cargo-active])>td.ant-table-cell{background:${token.colorPrimaryBg}}
        .lc-cargo-list .ant-table-tbody>tr:has([data-cargo-active])>td:first-child{box-shadow:inset 3px 0 ${token.colorPrimary}}
        .lc-cargo-list table{font-variant-numeric:tabular-nums}
        .lc-cargo-list .ant-table-thead th:not(.ant-table-selection-column) div{white-space:normal;max-width:100%}
        .lc-cargo-list .ant-table tr>.lc-cargo-spacer{padding:0!important;cursor:default}
        .lc-cargo-list :is(.ant-table-body,.ant-table-content) col.ant-table-selection-col{width:54px!important}
        .lc-cargo-list th.ant-table-selection-column{padding-inline:5px!important;white-space:nowrap}
        .lc-cargo-list.is-bound tr:not(:hover):not(:focus-within) .ant-table-selection-column .ant-checkbox-wrapper:not(.ant-checkbox-wrapper-checked):not(:has(.ant-checkbox-indeterminate)){opacity:0}
      `}</style>
      {linking && (
        <Flex vertical gap="middle">
          <WorkspaceEditorHeader
            label="Привязка заказов"
            backLabel="К заказам карго"
            onBack={back}
            disabled={saving}
            title="Выберите карточку ДТ"
          />
          <OrderLabels orders={linking} clients />
          <CargoCardPicker onClose={back} onSelect={registry.bind} saving={saving} />
        </Flex>
      )}
      <div hidden={!!linking}>
        <WorkspaceRegistryLayout sidebar={sidebar}>
          <Card className={'lc-cargo-list' + (isFree ? '' : ' is-bound')}>
            <div className="lc-cargo-tools">{toolbar}</div>
            {split && (
              <Tabs
                activeKey={registry.tab}
                onChange={(key) => registry.switchTab(key === 'free' ? 'free' : 'bound')}
                items={tabs}
              />
            )}
            {hasSelection && <Selection registry={registry} create={access.canCreateProcess} />}
            {registry.failure && (
              <Alert
                type="error"
                message={registry.failure}
                action={<Button onClick={registry.refresh}>Повторить</Button>}
              />
            )}
            {registry.transportError && (
              <Alert
                type="warning"
                message="Не удалось загрузить перевозки"
                action={<Button onClick={registry.reload}>Повторить</Button>}
              />
            )}
            <CargoRegistryTable table={table} registry={registry} canRead={access.canRead} onOpen={openOrder}>
              {body}
            </CargoRegistryTable>
          </Card>
        </WorkspaceRegistryLayout>
      </div>
    </div>
  );
});
