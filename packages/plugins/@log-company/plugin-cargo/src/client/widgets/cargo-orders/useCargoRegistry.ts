/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App } from 'antd';
import { useAPIClient, useApp } from '@nocobase/client';
import { DATA_SOURCE_DIRTY_EVENT } from '@nocobase/flow-engine';
import type { TableBlockModel } from '@nocobase/client';
import { useCallback, useEffect, useState } from 'react';
import { LOGISTICS_RECORDS_CHANGED, openWorkspaceCreateProcess } from '@log-company/plugin-process-governance/client';
import {
  applyRegistryTab,
  bindCargoOrders,
  CargoSaveError,
  loadCargoTransport,
  otherOrderCount,
  relationIds,
  type CargoTransportInfo,
  type Identifier,
  type Order,
  type OrderResource,
  type Registration,
} from '../../entities/cargo';
import { CARGO_ORDERS_CHANGED } from './model';

export function useCargoRegistry(table: TableBlockModel, split: boolean) {
  const api = useAPIClient();
  const { flowEngine } = useApp();
  const { message } = App.useApp();
  const resource: OrderResource = table.resource;
  const [tab, setTab] = useState<Registration>('bound');
  const [currentId, select] = useState<string>();
  const [linking, link] = useState<Order[]>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [retry, refetch] = useState(0);
  const rows = resource.getData();
  const [counts, setCounts] = useState<{ rows: Order[]; value: number }>();
  const [transport, setTransport] = useState<{ rows: Order[]; map?: Map<string, CargoTransportInfo> }>();
  const selected = resource.getSelectedRows();
  const current = rows.find((row) => String(row.id) === currentId);
  const isFree = split && tab === 'free';
  const refresh = useCallback(async () => {
    try {
      await resource.refresh();
      if (!resource.getData().length && resource.getPage() > 1) {
        resource.setPage(1);
        await resource.refresh();
      }
      setFailure(undefined);
    } catch {
      setFailure('Не удалось обновить заказы. Повторите загрузку.');
    }
  }, [resource]);

  useEffect(() => {
    function clearSelection() {
      resource.setSelectedRows([]);
      link(undefined);
    }
    function changed() {
      clearSelection();
      refresh();
    }
    function onDirty({ dataSourceKey, resourceNames }: { dataSourceKey?: string; resourceNames?: string[] }) {
      // The native delete action refreshes the page itself but preserves selection across pages.
      if (dataSourceKey === 'main' && resourceNames?.includes('cargo_orders')) clearSelection();
    }
    const emitter = table.flowEngine.emitter;
    emitter.on(DATA_SOURCE_DIRTY_EVENT, onDirty);
    // Order editors in nested views publish saves on the application engine.
    flowEngine.emitter.on(CARGO_ORDERS_CHANGED, changed);
    flowEngine.emitter.on(LOGISTICS_RECORDS_CHANGED, changed);
    return () => {
      emitter.off(DATA_SOURCE_DIRTY_EVENT, onDirty);
      flowEngine.emitter.off(CARGO_ORDERS_CHANGED, changed);
      flowEngine.emitter.off(LOGISTICS_RECORDS_CHANGED, changed);
    };
  }, [table, flowEngine, resource, refresh]);

  useEffect(() => {
    if (!split || resource.loading) return;
    let active = true;
    async function loadCount() {
      const value = await otherOrderCount(resource, tab);
      if (active) setCounts({ rows, value });
    }
    loadCount().catch(() => {
      if (active) setCounts(undefined);
    });
    const ids = relationIds(rows.map((row) => row.shipment_id));
    async function loadTransport() {
      const map = await loadCargoTransport(api, ids);
      if (active) setTransport({ rows, map });
    }
    if (ids.length)
      loadTransport().catch(() => {
        if (active) setTransport({ rows });
      });
    return () => {
      active = false;
    };
  }, [api, resource, rows, tab, split, retry, resource.loading]);

  function switchTab(next: Registration) {
    if (tab === next || saving) return;
    select(undefined);
    setTab(next);
    applyRegistryTab(resource, next);
    resource.setData([]);
    refresh();
  }

  async function bind(shipmentId: Identifier) {
    if (!linking || saving) return;
    setSaving(true);
    try {
      await bindCargoOrders(
        api,
        shipmentId,
        linking.map((order) => order.id),
      );
      link(undefined);
      select(undefined);
      resource.setSelectedRows([]);
      table.flowEngine.markDataSourceDirty('main', 'cargo_orders');
      flowEngine.emitter.emit(CARGO_ORDERS_CHANGED);
      message.success('Заказы привязаны к карточке ДТ');
    } catch (error) {
      message.error(
        error instanceof CargoSaveError ? error.message : 'Не удалось привязать заказы. Повторите попытку.',
      );
    } finally {
      setSaving(false);
    }
  }
  async function createProcess(orders: Order[]) {
    try {
      await openWorkspaceCreateProcess(
        table,
        orders.map((order) => ({ id: String(order.id), label: 'КГ-' + order.id })),
      );
    } catch {
      message.error('Не удалось открыть создание процесса.');
    }
  }
  return {
    tab,
    isFree,
    switchTab,
    selected,
    clear: () => resource.setSelectedRows([]),
    current,
    toggle: (order?: Order) => select(order && currentId !== String(order.id) ? String(order.id) : undefined),
    linking,
    link,
    bind,
    saving,
    createProcess,
    failure,
    refresh,
    count: (key: Registration) =>
      key === tab ? resource.getCount() : counts?.rows === rows ? counts.value : undefined,
    transport: transport?.rows === rows ? transport.map : undefined,
    transportLoading: split && transport?.rows !== rows,
    transportError: transport?.rows === rows && !transport.map,
    reload: () => {
      setTransport(undefined);
      refetch((n) => n + 1);
    },
  };
}
