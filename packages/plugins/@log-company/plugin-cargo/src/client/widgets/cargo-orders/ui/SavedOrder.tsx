/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { useAPIClient, useRequest } from '@nocobase/client';
import { Alert, Spin } from 'antd';
import type { CargoCardDetails } from '@log-company/plugin-process-governance/client';
import { getOrder, type Identifier, type Order } from '../../../entities/cargo';
import { OrderEditor } from './OrderEditor';
import { OrderLoadError } from './OrderElements';

export function SavedOrder({
  id,
  onSaved,
  onClose,
  inModal,
  inline,
  expectedShipmentId,
  ...options
}: {
  inline?: boolean;
  createAction?: React.ReactNode;
  expectedShipmentId?: string;
  card?: CargoCardDetails;
  onDirty?(): void;
  onSaving?(value: boolean): void;
  inModal?: boolean;
  id: Identifier;
  onSaved: (id: Identifier) => void;
  onClose?: () => void;
}) {
  const api = useAPIClient();
  const result = useRequest<Order>(() => getOrder(api, id, inline), { refreshDeps: [id, inline] });
  if (result.loading) return <Spin />;
  if (result.error || result.data?.id == null)
    return <OrderLoadError message="Не удалось открыть заказ" retry={result.refresh} onClose={onClose} />;
  if (inline && String(result.data.shipment_id) !== expectedShipmentId)
    return <Alert type="warning" message="Заказ больше не связан с этой карточкой ДТ." />;
  return (
    <OrderEditor
      inModal={inModal}
      order={result.data}
      shipmentId={inline ? expectedShipmentId : undefined}
      reload={result.refresh}
      onSaved={onSaved}
      onClose={onClose}
      inline={inline}
      {...options}
    />
  );
}
