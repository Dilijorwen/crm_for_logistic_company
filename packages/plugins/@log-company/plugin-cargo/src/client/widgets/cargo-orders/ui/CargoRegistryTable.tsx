/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Button, Typography } from 'antd';
import type { TableColumnsType, TableProps } from 'antd';
import type { TableBlockModel } from '@nocobase/client';
import React from 'react';
import { type Order } from '../../../entities/cargo';
import type { useCargoRegistry } from '../useCargoRegistry';
import { CargoTransport } from './CargoTransport';
import { orderDate, OrderBalance, OrderStatus } from './RegistryValues';

interface Content {
  model?: TableBlockModel;
  children?: React.ReactNode;
  columns?: TableColumnsType<Order>;
  dataSource?: Order[];
  size?: TableProps<Order>['size'];
  pagination?: TableProps<Order>['pagination'];
}

interface Props {
  table: TableBlockModel;
  registry: Pick<
    ReturnType<typeof useCargoRegistry>,
    'isFree' | 'current' | 'transportLoading' | 'transport' | 'toggle'
  >;
  children: React.ReactNode;
  canRead(field: string): boolean;
  onOpen(id: Order['id']): void;
}

export function CargoRegistryTable({ table, registry, children, canRead, onOpen }: Props) {
  function cell(name: string, order: Order) {
    switch (name) {
      case 'id':
        return (
          <Button
            type="link"
            size="small"
            style={{ padding: 0, fontWeight: 600 }}
            onClick={(event) => {
              event.stopPropagation();
              onOpen(order.id);
            }}
          >
            КГ-{order.id}
          </Button>
        );
      case 'createdAt':
        return orderDate(order.createdAt);
      case 'client':
        return <Typography.Text strong>{order.client?.name || '—'}</Typography.Text>;
      case 'goods':
        return order.goods?.map((item) => item.name).join(', ') || '—';
      case 'quantity':
        return order.goods?.length
          ? order.goods.reduce((total, item) => total + item.quantity, 0).toLocaleString('ru-RU')
          : '—';
      case 'status':
        return <OrderStatus status={order.status} />;
      case 'payments':
        return canRead('billed_rub') ? <OrderBalance order={order} /> : '—';
      case 'shipment':
        return (
          <CargoTransport
            host={table}
            order={order}
            transport={registry.transport?.get(String(order.shipment_id))}
            transportLoading={registry.transportLoading}
          />
        );
    }
  }

  function project(node: React.ReactNode): React.ReactNode {
    if (!React.isValidElement<Content>(node)) return node;
    if (node.props.model !== table || !node.props.columns || !node.props.dataSource)
      return node.props.children
        ? React.cloneElement(node, undefined, React.Children.map(node.props.children, project))
        : node;
    const columns = node.props.columns.flatMap((column): TableColumnsType<Order> => {
      if (column.hidden) return [];
      // NocoBase sizes header text from the saved width. Only the spacer should grow with the viewport.
      if (column.key === 'empty') return [{ ...column, className: 'lc-cargo-spacer' }];
      const source = 'dataIndex' in column ? String(column.dataIndex) : '';
      if (source === 'goods' && !canRead('goods')) return [];
      const field = source === 'goods' && column.key === table.uid + 'colquantity' ? 'quantity' : source;
      if (field === 'shipment' && (registry.isFree || !canRead('shipment_id'))) return [];
      const known = ['id', 'createdAt', 'client', 'goods', 'quantity', 'status', 'payments', 'shipment'].includes(
        field,
      );
      return [
        {
          ...column,
          ...(known && { render: (_value: unknown, row: Order) => cell(field, row), ellipsis: false }),
          onCell: (row, index) => {
            const props = column.onCell?.(row, index) ?? {};
            return {
              ...props,
              ...(row.id === registry.current?.id && { 'data-cargo-active': true }),
              ...(known && { editable: false }),
              onClick: (event) => {
                props.onClick?.(event);
                if (event.defaultPrevented || (event.target as Element).closest('a,button,input,[role=button],label'))
                  return;
                registry.toggle(row);
              },
            };
          },
        },
      ];
    });
    const { pagination } = node.props;
    return React.cloneElement(node, {
      columns,
      size: 'small',
      pagination: pagination && { ...pagination, size: 'default', showTotal: undefined },
    });
  }
  return <>{React.Children.map(children, project)}</>;
}
