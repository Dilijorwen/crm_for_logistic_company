/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useRef, useState } from 'react';
import { Form } from 'antd';
import { useAPIClient, useApp } from '@nocobase/client';
import {
  CargoSaveError,
  CargoOrderConflict,
  createOrder,
  updateOrder,
  type Identifier,
  type Order,
  type OrderValues,
} from '../../entities/cargo';
import { CARGO_ORDERS_CHANGED, changedOrderValues, useCargoAccess } from './model';

export function useOrderForm(
  order: Order | undefined,
  onSaved: ((id: Identifier) => void) | undefined,
  shipmentId?: Identifier,
  onSaving?: (value: boolean) => void,
) {
  const api = useAPIClient();
  const { flowEngine } = useApp();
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
  const [conflict, setConflict] = useState(false);
  const show = (name: string) => (order ? canRead(name) : hasWriteAccess(name));
  const canWrite = (name: string) => !saving && hasWriteAccess(name);
  const dirtyFields = useRef(new Set<string>());

  function onValuesChange(change: Partial<OrderValues>) {
    for (const field of Object.keys(change)) dirtyFields.current.add(field);
    if ('china_currency' in change && canWrite('china_purchase_rate')) {
      form.setFieldValue('china_purchase_rate', null);
      dirtyFields.current.add('china_purchase_rate');
    }
  }

  async function save(values: OrderValues) {
    if (pending.current || !canSave || !onSaved) return;
    pending.current = true;
    onSaving?.(true);
    setSaving(true);
    setError(undefined);
    try {
      if (!order) {
        const created = await createOrder(api, {
          client_id: values.client_id,
          goods: values.goods,
          ...(shipmentId != null && { shipment_id: shipmentId }),
        });
        flowEngine.emitter.emit(CARGO_ORDERS_CHANGED);
        onSaved(created.id);
      } else {
        const patch = changedOrderValues(values, (field) => dirtyFields.current.has(field), hasWriteAccess);
        if (Object.keys(patch).length) {
          await updateOrder(api, order, patch, shipmentId == null ? undefined : String(shipmentId));
          flowEngine.emitter.emit(CARGO_ORDERS_CHANGED);
        }
        onSaved(order.id);
      }
    } catch (error) {
      setConflict(error instanceof CargoOrderConflict);
      setError(
        error instanceof CargoSaveError
          ? error.message
          : 'Не удалось сохранить заказ. Проверьте значения и права доступа, затем повторите.',
      );
    } finally {
      pending.current = false;
      onSaving?.(false);
      setSaving(false);
    }
  }

  return {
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
  };
}
