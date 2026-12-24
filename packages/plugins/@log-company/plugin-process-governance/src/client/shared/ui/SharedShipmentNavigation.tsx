/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ArrowRightOutlined, LinkOutlined } from '@ant-design/icons';
import { Button, Popover, Space, Typography, theme, type FormInstance } from 'antd';
import type { WorkspaceCargoOrder } from './WorkspaceCargo';
import type { CreateFormModel } from '@nocobase/client';
import type { SharedShipmentEdits } from '../lib';
import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from 'react';

interface VehicleTab {
  key: string;
  label: string;
  shipmentIds: string[];
}

export interface ProcessCardTab {
  key: string;
  shipmentId?: string;
  label: string;
  invoice?: string;
  pendingCargo?: WorkspaceCargoOrder[];
}

interface CardTabs {
  ids: ReadonlySet<string>;
  cards: ProcessCardTab[];
  currentKey?: string;
  select(id: string): void;
}

export interface ShipmentNavigation {
  graph?: boolean;
  cardNumbers?: Readonly<Record<string, number>>;
  vehicles: VehicleTab[];
  edits: SharedShipmentEdits;
  selectVehicle(key: string): void;
  tabs: ReadonlyMap<string, CardTabs>;
  bind(key: string, cards: CardTabs): () => void;
}

export const VehicleKeyContext = createContext('');
const CardNavigation = createContext<ShipmentNavigation | null>(null);

export function useShipmentNavigation() {
  return useContext(CardNavigation);
}

export function useProcessCardNumbers() {
  return useContext(CardNavigation)?.cardNumbers;
}

export function SharedShipmentNavigation({
  graph,
  cardNumbers,
  vehicles,
  edits,
  selectVehicle,
  children,
}: React.PropsWithChildren<
  Pick<ShipmentNavigation, 'vehicles' | 'selectVehicle' | 'edits' | 'cardNumbers' | 'graph'>
>) {
  const [tabs, setTabs] = useState<ReadonlyMap<string, CardTabs>>(() => new Map());
  const bind = useCallback((key: string, cards: CardTabs) => {
    setTabs((current) => new Map(current).set(key, cards));
    return () => {
      setTabs((current) => {
        if (current.get(key) !== cards) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    };
  }, []);
  return (
    <CardNavigation.Provider value={{ graph, cardNumbers, vehicles, selectVehicle, tabs, bind, edits }}>
      {children}
    </CardNavigation.Provider>
  );
}

export function SharedShipmentLinks({
  shipmentId,
  rows,
  currentKey,
  items,
  select,
  form,
  emitter,
}: {
  shipmentId?: number | string;
  rows?: { id?: number | string; invoice_number?: string }[];
  currentKey?: string;
  items: ProcessCardTab[];
  form: FormInstance;
  emitter: CreateFormModel['emitter'];
  select(id: string): void;
}) {
  const navigation = useContext(CardNavigation);
  const key = useContext(VehicleKeyContext);
  const { token } = theme.useToken();
  const [showOwners, setShowOwners] = useState(false);
  const bind = navigation?.bind;
  // Only saved record IDs identify a common card. Draft keys are local to a vehicle.
  const ids = rows?.flatMap((row) => (row?.id == null ? [] : [String(row.id)])).join(',');
  const cards = useMemo(
    () =>
      items.map((item, index) => {
        const row = rows?.[index];
        return { ...item, shipmentId: row?.id == null ? undefined : String(row.id), invoice: row?.invoice_number };
      }),
    [items, rows],
  );
  const edits = navigation?.edits;
  useLayoutEffect(() => {
    if (key && edits) return edits.bind(form, emitter);
  }, [key, edits, form, emitter]);
  useLayoutEffect(() => {
    if (!key || ids == null || !bind) return;
    edits?.restore(form);
  }, [key, ids, bind, edits, form]);
  useLayoutEffect(() => {
    if (!key || ids == null || !bind) return;
    return bind(key, { ids: new Set(ids ? ids.split(',') : []), select, currentKey, cards });
  }, [key, ids, bind, select, currentKey, cards]);
  if (!navigation || shipmentId == null) return null;
  const id = String(shipmentId);
  const current = navigation.vehicles.find((vehicle) => vehicle.key === key);
  const others = navigation.vehicles.filter(
    (vehicle) =>
      vehicle.key !== key && (navigation.tabs.get(vehicle.key)?.ids.has(id) ?? vehicle.shipmentIds.includes(id)),
  );
  if (!current || !others.length) return null;
  const peers = (
    <div
      role="group"
      aria-label="Общая карточка ДТ"
      style={{
        background: token.colorPrimaryBg,
        borderRadius: token.borderRadius,
        padding: token.paddingXS,
        color: token.colorPrimaryText,
      }}
    >
      <Space wrap size="middle">
        <strong>
          <LinkOutlined /> Общая карточка ДТ
        </strong>
        <Typography.Text
          aria-current="true"
          style={{ borderInlineStart: '1px solid ' + token.colorPrimaryBorder, paddingInlineStart: token.paddingSM }}
        >
          {current.label}
        </Typography.Text>
        {others.map((vehicle) => (
          <Button
            key={vehicle.key}
            type="link"
            size="small"
            disabled={!navigation.tabs.has(vehicle.key)}
            aria-label={'Показать эту карточку · ' + vehicle.label}
            onClick={() => {
              setShowOwners(false);
              navigation.tabs.get(vehicle.key)?.select(id);
              navigation.selectVehicle(vehicle.key);
            }}
          >
            {vehicle.label} <ArrowRightOutlined />
          </Button>
        ))}
      </Space>
    </div>
  );
  if (!navigation.graph) return peers;
  return (
    <Popover
      open={showOwners}
      onOpenChange={setShowOwners}
      trigger={['hover', 'click']}
      content={peers}
      destroyTooltipOnHide
    >
      <Button
        size="small"
        type="link"
        aria-label="Общая карточка ДТ"
        aria-expanded={showOwners}
        icon={<LinkOutlined />}
      >
        {others.length + 1} ТС
      </Button>
    </Popover>
  );
}
