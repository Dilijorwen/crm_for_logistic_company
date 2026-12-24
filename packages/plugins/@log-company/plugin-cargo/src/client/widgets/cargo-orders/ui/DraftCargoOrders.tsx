/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { WorkspaceCargoData, WorkspaceCargoDraft } from '@log-company/plugin-process-governance/client';
import { Button, Flex, Tag, Typography } from 'antd';
import React, { useLayoutEffect, useState } from 'react';
import type { useCargoAccess } from '../model';
import { CargoOrderMenu } from './CargoOrderMenu';
import { OrderEditor } from './OrderEditor';
import { ProcessOrderList } from './ProcessOrders';

export function DraftCargoOrders({
  data,
  shipmentId,
  draft,
  access,
}: {
  data: WorkspaceCargoData;
  shipmentId?: string;
  draft: WorkspaceCargoDraft;
  access: ReturnType<typeof useCargoAccess>;
}) {
  const { orderIds, orders, onChange, onEditing, disabled } = draft;
  const [editing, setEditing] = useState<number>();
  const pendingCount = orderIds.length + orders.length;
  useLayoutEffect(() => {
    if (editing == null) return;
    onEditing(true);
    return () => onEditing(false);
  }, [editing, onEditing]);
  if (!data.canCreate && !access.canBind && !shipmentId && !pendingCount) return null;
  return (
    <ProcessOrderList
      data={data}
      shipmentId={shipmentId}
      pendingCount={pendingCount}
      action={
        editing == null && (
          <CargoOrderMenu
            access={access}
            draft={draft}
            disabled={disabled}
            onCreate={data.canCreate ? () => setEditing(orders.length) : undefined}
          />
        )
      }
      creation={
        <Flex vertical gap="small">
          <Typography.Text type="secondary">Заказы и привязки сохранятся вместе с ТС.</Typography.Text>
          {!!orderIds.length && (
            <Flex wrap gap="small">
              {orderIds.map((id) => (
                <Tag
                  key={id}
                  closable={!disabled}
                  onClose={(event) => {
                    event.preventDefault();
                    onChange(
                      orderIds.filter((current) => current !== id),
                      orders,
                    );
                  }}
                >
                  КГ-{id}
                </Tag>
              ))}
            </Flex>
          )}
          {orders.map((order, index) => (
            <Flex key={index} wrap gap="small" align="center">
              <Typography.Text strong>Новый заказ {index + 1}</Typography.Text>
              <Typography.Text>
                {order.goods.map((item) => item.name + ' × ' + item.quantity).join(', ')}
              </Typography.Text>
              <Button
                size="small"
                disabled={disabled || editing != null || !data.canCreate}
                onClick={() => setEditing(index)}
              >
                Изменить
              </Button>
              <Button
                size="small"
                disabled={disabled || editing != null}
                onClick={() =>
                  onChange(
                    orderIds,
                    orders.filter((_, position) => position !== index),
                  )
                }
              >
                Убрать
              </Button>
            </Flex>
          ))}
          {editing != null && (
            <OrderEditor
              inline
              draft={orders[editing]}
              onClose={() => setEditing(undefined)}
              onDraftSave={({ client_id, goods }) => {
                const next = [...orders];
                next[editing] = { client_id: String(client_id), goods };
                onChange(orderIds, next);
                setEditing(undefined);
              }}
            />
          )}
        </Flex>
      }
    />
  );
}
