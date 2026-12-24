/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useMemo, useState } from 'react';
import { FlowEngineContext } from '@nocobase/flow-engine';
import { useAPIClient, useApp } from '@nocobase/client';
import type { Identifier, OrderValues } from '../../entities/cargo';

export const CARGO_ORDERS_CHANGED = 'log-company:cargo-orders-changed';

const orderFields: (keyof OrderValues)[] = [
  'client_id',
  'status',
  'shipment_id',
  'goods',
  'payments',
  'billed_rub',
  'billed_usd',
  'upd_number',
  'upd_date',
  'china_payment',
  'china_currency',
  'china_purchase_rate',
  'russia_costs',
];
const relations: Partial<Record<keyof OrderValues, string>> = { client_id: 'client', shipment_id: 'shipment' };

type Action = 'list' | 'create' | 'update';
type Check = (actionName: Action, fields?: string[]) => Promise<boolean>;
type Grant = { allowed: boolean; fields: Set<string> };
async function loadGrant(check: Check, action: Action): Promise<Grant> {
  const allowed = await check(action);
  const fields = new Set<string>();
  if (allowed) {
    await Promise.all(
      orderFields.map(async (field) => {
        const relation = relations[field];
        if ((await check(action, [field])) || (relation && (await check(action, [relation])))) fields.add(field);
      }),
    );
  }
  return { allowed, fields };
}

export function useCargoAccess(id?: Identifier, canUpdate?: boolean) {
  const app = useApp();
  const api = useAPIClient();
  const role = api.auth.role;
  const token = api.auth.token;
  const action = id == null ? 'create' : 'update';
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ role, token, action, attempt }), [role, token, action, attempt]);
  const [result, setResult] = useState<{
    request: typeof request;
    grants?: { read: Grant; write: Grant; canBind: boolean; canCreateProcess: boolean };
  }>();
  useEffect(() => {
    let current = true;
    async function refresh() {
      // A late roles:check response must never replace the application's active role permissions.
      const acl = new FlowEngineContext(app.flowEngine).acl;
      await acl.load();
      if (!current) return;
      const check: Check = async (actionName, fields) =>
        Boolean(
          await acl.aclCheck({
            resourceName: 'cargo_orders',
            dataSourceKey: 'main',
            actionName,
            fields,
          }),
        );
      const [read, write] = await Promise.all([loadGrant(check, 'list'), loadGrant(check, action)]);
      const canBind =
        read.fields.has('shipment_id') &&
        (action === 'update'
          ? write.fields.has('shipment_id')
          : (await check('update', ['shipment_id'])) || (await check('update', ['shipment'])));
      const canCreateProcess =
        canBind &&
        (
          await Promise.all(
            ['transport_runs', 'shipments'].map((resourceName) =>
              acl.aclCheck({ resourceName, dataSourceKey: 'main', actionName: 'create' }),
            ),
          )
        ).every(Boolean);
      if (current) setResult({ request, grants: { read, write, canBind, canCreateProcess } });
    }
    refresh().catch(() => {
      if (current) setResult({ request });
    });
    return () => {
      current = false;
    };
  }, [app, action, request]);
  const active = result?.request === request ? result : undefined;
  return {
    loading: !active,
    error: !!active && !active.grants,
    retry: () => setAttempt((previous) => previous + 1),
    canList: !!active?.grants?.read.allowed,
    canBind: canUpdate !== false && !!active?.grants?.canBind,
    canCreateProcess: !!active?.grants?.canCreateProcess,
    canRead: (field: string) => !!active?.grants?.read.fields.has(field),
    canWrite: (field: string) => canUpdate !== false && !!active?.grants?.write.fields.has(field),
    canSave: canUpdate !== false && !!active?.grants?.write.allowed,
  };
}

export function changedOrderValues(
  values: Partial<OrderValues>,
  touched: (name: string) => boolean,
  writable: (name: string) => boolean,
): Partial<OrderValues> {
  const entries = Object.entries(values).filter(([name]) => touched(name) && writable(name));
  return Object.fromEntries(entries.map(([name, value]) => [name, value === undefined || value === '' ? null : value]));
}
