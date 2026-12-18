/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ArrowRightOutlined, LinkOutlined } from '@ant-design/icons';
import { Button, Space, Typography, theme, type FormInstance } from 'antd';
import type { CreateFormModel } from '@nocobase/client';
import type { SharedShipmentEdits } from '../lib';
import React, { createContext, useCallback, useContext, useLayoutEffect, useState } from 'react';

interface VehicleTab {
  key: string;
  label: string;
  shipmentIds: string[];
}

interface CardTabs {
  ids: ReadonlySet<string>;
  select(id: string): void;
}

interface Navigation {
  cardNumbers?: Readonly<Record<string, number>>;
  vehicles: VehicleTab[];
  edits: SharedShipmentEdits;
  selectVehicle(key: string): void;
  tabs: ReadonlyMap<string, CardTabs>;
  bind(key: string, cards: CardTabs): () => void;
}

export const VehicleKeyContext = createContext('');
const CardNavigation = createContext<Navigation | null>(null);

export function useProcessCardNumbers() {
  return useContext(CardNavigation)?.cardNumbers;
}

export function SharedShipmentNavigation({
  cardNumbers,
  vehicles,
  edits,
  selectVehicle,
  children,
}: React.PropsWithChildren<Pick<Navigation, 'vehicles' | 'selectVehicle' | 'edits' | 'cardNumbers'>>) {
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
    <CardNavigation.Provider value={{ cardNumbers, vehicles, selectVehicle, tabs, bind, edits }}>
      {children}
    </CardNavigation.Provider>
  );
}

export function SharedShipmentLinks({
  shipmentId,
  rows,
  select,
  form,
  emitter,
}: {
  shipmentId?: number | string;
  rows?: { id?: number | string }[];
  form: FormInstance;
  emitter: CreateFormModel['emitter'];
  select(id: string): void;
}) {
  const navigation = useContext(CardNavigation);
  const key = useContext(VehicleKeyContext);
  const { token } = theme.useToken();
  const bind = navigation?.bind;
  // Only saved record IDs identify a common card. Draft keys are local to a vehicle.
  const ids = rows?.flatMap((row) => (row?.id == null ? [] : [String(row.id)])).join(',');
  const edits = navigation?.edits;
  useLayoutEffect(() => {
    if (key && edits) return edits.bind(form, emitter);
  }, [key, edits, form, emitter]);
  useLayoutEffect(() => {
    if (!key || ids == null || !bind) return;
    edits?.restore(form);
    return bind(key, { ids: new Set(ids ? ids.split(',') : []), select });
  }, [key, ids, bind, select, edits, form]);
  if (!navigation || shipmentId == null) return null;
  const id = String(shipmentId);
  const current = navigation.vehicles.find((vehicle) => vehicle.key === key);
  const others = navigation.vehicles.filter(
    (vehicle) =>
      vehicle.key !== key && (navigation.tabs.get(vehicle.key)?.ids.has(id) ?? vehicle.shipmentIds.includes(id)),
  );
  if (!current || !others.length) return null;
  return (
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
}
