/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LOGISTICS_RECORDS_CHANGED } from '@log-company/plugin-process-governance/client';
import { useAPIClient, type FieldModel } from '@nocobase/client';
import { useEffect, useMemo, useState } from 'react';
import { loadDirectoryLinks, readClientRelations, relationIds } from '../../entities/cargo';
import { CARGO_ORDERS_CHANGED } from './model';

type DirectoryLinks = Awaited<ReturnType<typeof loadDirectoryLinks>>;

export function useDirectoryLinks(host: FieldModel, value: unknown, orders: boolean, previewClientId?: string) {
  const api = useAPIClient();
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);
  const ids = relationIds(value).join(',');
  const { role, token } = api.auth;
  const request = useMemo(
    () => ({ ids, orders, revision, role, token, previewClientId }),
    [ids, orders, revision, role, token, previewClientId],
  );
  const [result, setResult] = useState<{ request: typeof request; links?: DirectoryLinks }>();
  useEffect(() => {
    const emitter = host.flowEngine.emitter;
    async function changed() {
      try {
        if (!previewClientId) await host.context.resource?.refresh();
      } catch {
        host.context.message?.error('Не удалось обновить данные клиента');
      }
      refresh();
    }
    emitter.on(LOGISTICS_RECORDS_CHANGED, changed);
    if (orders) emitter.on(CARGO_ORDERS_CHANGED, changed);
    return () => {
      emitter.off(LOGISTICS_RECORDS_CHANGED, changed);
      emitter.off(CARGO_ORDERS_CHANGED, changed);
    };
  }, [host, orders, previewClientId]);
  useEffect(() => {
    if (!request.ids && !request.previewClientId) return;
    let active = true;
    async function load() {
      try {
        const selected = request.previewClientId
          ? await readClientRelations(api, request.previewClientId, request.orders)
          : request.ids.split(',');
        if (!active) return;
        const links = await loadDirectoryLinks(api, selected ?? [], request.orders);
        if (active) setResult({ request, links: selected ? links : { ...links, restricted: true } });
      } catch {
        if (active) setResult({ request });
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [request, api]);
  const current = result?.request === request ? result : undefined;
  return {
    loading: !!(ids || previewClientId) && !current,
    error: !!current && !current.links,
    links: current?.links,
    refresh,
  };
}
