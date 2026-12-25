/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type {
  CargoWorkspaceProps,
  WorkspaceCargoData,
  WorkspaceCargoDraft,
  WorkspaceCargoOrder,
} from '@log-company/plugin-process-governance/client';
import { useAPIClient, useApp } from '@nocobase/client';
import { formatDecimal, LOGISTICS_RECORDS_CHANGED } from '@log-company/plugin-process-governance/client';
import { Alert, App, Button, Card, Flex, Tag, Typography, theme } from 'antd';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { CARGO_STATUS_LABELS, isCargoIdentifier } from '../../../../contracts/cargo';
import { listLinkedOrders, totalPayments, type Identifier, type OrderValues } from '../../../entities/cargo';
import { CARGO_ORDERS_CHANGED, useCargoAccess } from '../model';
import { OrderDialog, type OrderSelection } from './OrderDialog';
import { OrderEditor } from './OrderEditor';
import { InlineOrder, ProcessOrderList } from './ProcessOrders';
import { statusColor } from './ProcessOrderForm';
import { CargoOrderMenu } from './CargoOrderMenu';
import { DraftCargoOrders } from './DraftCargoOrders';

interface LinkedOrdersState {
  access: ReturnType<typeof useCargoAccess>;
  onSaving(saving: boolean): void;
  included: Set<string>;
  data?: WorkspaceCargoData;
  create?: (shipmentId: string) => void;
  inline?: boolean;
  creation?: (shipmentId: string) => React.ReactNode;
  start?: (shipmentId: string) => void;
  creatingAbove?: boolean;
}

const OrdersContext = createContext<LinkedOrdersState | undefined>(undefined);
const DraftContext = createContext<WorkspaceCargoDraft | undefined>(undefined);

function useOrdersChanged(refresh?: () => void, includeProcess = false) {
  const { flowEngine } = useApp();
  useEffect(() => {
    if (!refresh) return;
    flowEngine.emitter.on(CARGO_ORDERS_CHANGED, refresh);
    if (includeProcess) flowEngine.emitter.on(LOGISTICS_RECORDS_CHANGED, refresh);
    return () => {
      flowEngine.emitter.off(CARGO_ORDERS_CHANGED, refresh);
      if (includeProcess) flowEngine.emitter.off(LOGISTICS_RECORDS_CHANGED, refresh);
    };
  }, [flowEngine, refresh, includeProcess]);
}

export function CargoWorkspace({ shipmentIds = [], cardNumbers, inline, cards, render }: Partial<CargoWorkspaceProps>) {
  const { token } = theme.useToken();
  const api = useAPIClient();
  const { message } = App.useApp();
  const access = useCargoAccess();
  const allowed = access.canList && access.canRead('shipment_id');
  const canCreate = allowed && access.canSave && ['client_id', 'goods', 'shipment_id'].every(access.canWrite);
  const client = access.canRead('client_id');
  const status = access.canRead('status');
  const billedRub = inline && access.canRead('billed_rub');
  const billedUsd = inline && access.canRead('billed_usd');
  const payments = inline && access.canRead('payments');
  const [editor, setEditor] = useState<OrderSelection>();
  const [saving, setSaving] = useState(false);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [creatingAbove, setCreatingAbove] = useState(false);
  const [creating, setCreating] = useState<ReadonlySet<string>>(() => new Set());
  const newOrders = React.useRef(new Map<string, Partial<OrderValues>>());
  const [revision, setRevision] = useState(0);
  const refresh = React.useCallback(() => setRevision((value) => value + 1), []);
  useOrdersChanged(refresh, inline);
  const key = [...new Set(shipmentIds.filter(isCargoIdentifier))].sort().join(',');
  const included = useMemo(() => new Set(key ? key.split(',') : []), [key]);
  const request = useMemo(
    () => ({ included, allowed, client, status, revision, billedRub, billedUsd, payments, inline }),
    [included, allowed, client, status, revision, billedRub, billedUsd, payments, inline],
  );
  const [result, setResult] = useState<{ request: typeof request; orders?: Map<string, WorkspaceCargoOrder[]> }>();
  useEffect(() => {
    if (!request.allowed) {
      setEditor(undefined);
      setDrafts(new Map());
      setCreatingAbove(false);
      setCreating(new Set());
      newOrders.current.clear();
      setSaving(false);
      setResult(undefined);
      return;
    }
    let current = true;
    async function load() {
      const rows = await listLinkedOrders(api, [...request.included], request, () => current);
      if (!current) return;
      const orders = new Map<string, WorkspaceCargoOrder[]>();
      for (const row of rows) {
        const shipmentId = String(row.shipment_id);
        const items = orders.get(shipmentId) ?? [];
        const amounts = [
          request.billedRub && row.billed_rub != null ? formatDecimal(row.billed_rub) + ' ₽' : '',
          request.billedUsd && row.billed_usd != null ? formatDecimal(row.billed_usd) + ' $' : '',
        ].filter(Boolean);
        items.push({
          id: String(row.id),
          label: 'КГ-' + row.id + (request.client && row.client?.name ? ' — ' + row.client.name : ''),
          status: request.status && row.status ? CARGO_STATUS_LABELS[row.status] : undefined,
          statusColor: request.status && row.status ? statusColor[row.status] : undefined,
          billed: request.billedRub || request.billedUsd ? amounts.join(' / ') || '—' : undefined,
          received: request.payments ? formatDecimal(totalPayments(row.payments ?? [])) + ' ₽' : undefined,
        });
        orders.set(shipmentId, items);
      }
      setResult({ request, orders });
    }
    load().catch(() => {
      if (current) setResult({ request });
    });
    return () => {
      current = false;
    };
  }, [api, request]);

  const selected = result?.request === request ? result : undefined;
  const fromOrder =
    creatingAbove && canCreate && editor?.shipmentId && included.has(String(editor.shipmentId))
      ? String(editor.shipmentId)
      : undefined;
  const active =
    inline && !fromOrder && editor?.id != null && included.has(String(editor.shipmentId))
      ? String(editor.id)
      : undefined;
  const close = () => {
    if (!saving) {
      setCreatingAbove(false);
      setEditor(undefined);
    }
  };
  function open(id: string) {
    if (saving || active === id) return;
    if (!inline) return setEditor({ id });
    const shipmentId = [...(selected?.orders ?? [])].find(([, orders]) => orders.some((order) => order.id === id))?.[0];
    if (shipmentId) {
      setCreatingAbove(false);
      setEditor({ id, shipmentId });
    }
  }
  function start(shipmentId: string) {
    if (canCreate && !saving && included.has(shipmentId)) setCreating((current) => new Set(current).add(shipmentId));
  }
  function creation(shipmentId: string) {
    if (!canCreate || !creating.has(shipmentId)) return null;
    function cancel() {
      newOrders.current.delete(shipmentId);
      setCreating((current) => {
        const next = new Set(current);
        next.delete(shipmentId);
        return next;
      });
      setCreatingAbove(false);
    }
    return (
      <OrderEditor
        key={shipmentId}
        inline
        shipmentId={shipmentId}
        draft={newOrders.current.get(shipmentId)}
        onDirty={(values) => newOrders.current.set(shipmentId, values)}
        onSaving={setSaving}
        onClose={cancel}
        onSaved={(id) => {
          cancel();
          setEditor({ id, shipmentId });
          message.success('Заказ создан');
        }}
      />
    );
  }
  // Keep only unsaved order forms mounted when switching between nodes.
  const mounted = new Map(drafts);
  if (active) mounted.set(active, String(editor?.shipmentId));
  const data: WorkspaceCargoData | undefined = allowed
    ? {
        loading: !selected,
        byShipment: selected?.orders ?? new Map<string, WorkspaceCargoOrder[]>(),
        retry: selected && !selected.orders ? refresh : undefined,
        open,
        canCreate,
        canBind: access.canBind,
        renderDraft: (draft, children) =>
          children ? (
            <DraftContext.Provider value={draft}>{children}</DraftContext.Provider>
          ) : (
            data && <DraftCargoOrders access={access} data={data} draft={draft} />
          ),
        activeOrderId: active,
        close: inline ? close : undefined,
        saving,
        dirty: inline && (drafts.size > 0 || creating.size > 0),
        creation: fromOrder && (
          <Card
            className="lc-editor-surface lc-process-order-create"
            size="small"
            title="Новый заказ карго"
            extra={cards?.get(fromOrder)?.label}
            style={{ marginBottom: token.margin }}
          >
            {creation(fromOrder)}
          </Card>
        ),
        editor:
          inline &&
          [...mounted].map(
            ([id, shipmentId]) =>
              included.has(shipmentId) && (
                <div key={id} hidden={id !== active}>
                  <InlineOrder
                    id={id}
                    shipmentId={shipmentId}
                    card={cards?.get(shipmentId)}
                    createAction={
                      <CargoOrderMenu
                        access={access}
                        shipmentId={shipmentId}
                        disabled={saving}
                        onSaving={setSaving}
                        onCreate={
                          canCreate
                            ? () => {
                                start(shipmentId);
                                setCreatingAbove(true);
                              }
                            : undefined
                        }
                      />
                    }
                    saving={saving}
                    onSaving={setSaving}
                    onClose={close}
                    onDirty={() =>
                      setDrafts((current) => (current.has(id) ? current : new Map(current).set(id, shipmentId)))
                    }
                    onSaved={onSaved}
                  />
                </div>
              ),
          ),
      }
    : undefined;
  function onSaved(id: Identifier) {
    if (inline)
      setDrafts((current) => {
        const next = new Map(current);
        next.delete(String(id));
        return next;
      });
    setEditor((current) => (current === editor ? (editor?.id == null ? { id } : undefined) : current));
    message.success(editor?.id == null ? 'Заказ создан' : 'Заказ сохранён');
  }
  const create = canCreate
    ? (shipmentId: string) => {
        if (included.has(shipmentId)) setEditor({ shipmentId, cardNumber: cardNumbers?.[shipmentId] });
      }
    : undefined;

  return (
    <OrdersContext.Provider
      value={{
        access,
        onSaving: setSaving,
        included,
        data,
        create,
        inline,
        creation,
        start,
        creatingAbove: !!fromOrder,
      }}
    >
      {render?.(data)}
      {!inline && allowed && editor && <OrderDialog editor={editor} onSaved={onSaved} onClose={close} />}
    </OrdersContext.Provider>
  );
}

export function LinkedOrders({
  shipmentId,
  onOrderSaved,
  children,
}: React.PropsWithChildren<{
  shipmentId: string;
  onOrderSaved?: () => void;
}>) {
  const state = useContext(OrdersContext);
  const draft = useContext(DraftContext);
  const { token } = theme.useToken();
  const included = state?.included.has(shipmentId);
  useOrdersChanged(included ? onOrderSaved : undefined);
  if (!state || (!included && !state.inline)) return <>{children}</>;
  if (!included) return null;
  const { data, create, access, onSaving } = state;
  if (!data) return null;
  if (state.inline && draft)
    return <DraftCargoOrders shipmentId={shipmentId} access={access} draft={draft} data={data} />;
  const add = state.inline ? state.start : create;
  const action = (
    <CargoOrderMenu
      access={access}
      shipmentId={shipmentId}
      onSaving={onSaving}
      disabled={data.loading || !!data.retry || data.saving}
      onCreate={data.canCreate && add ? () => add(shipmentId) : undefined}
    />
  );
  if (state.inline) {
    const creation = state.creatingAbove ? undefined : state.creation?.(shipmentId);
    return (
      <ProcessOrderList
        key={shipmentId}
        shipmentId={shipmentId}
        data={data}
        creation={creation}
        action={!creation && !state.creatingAbove && action}
      />
    );
  }
  if (data.retry)
    return (
      <Alert
        type="warning"
        message="Не удалось загрузить заказы карго"
        action={<Button onClick={data.retry}>Повторить</Button>}
      />
    );
  const orders = data.byShipment.get(shipmentId) ?? [];
  if (!orders.length && !create && !access.canBind) return null;
  return (
    <Flex vertical gap="small" style={{ marginBottom: token.margin }}>
      <Flex wrap align="center" justify="space-between" gap="small">
        <Typography.Text strong>Заказы карго{orders.length ? ' · ' + orders.length : ''}</Typography.Text>
        {action}
      </Flex>
      {orders.map((order) => (
        <Flex wrap key={order.id} align="center" justify="space-between" gap="small">
          <Typography.Link onClick={() => data.open(order.id)}>{order.label}</Typography.Link>
          {order.status && <Tag>{order.status}</Tag>}
        </Flex>
      ))}
    </Flex>
  );
}
