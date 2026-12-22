/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { DATA_SOURCE_DIRTY_EVENT } from '@nocobase/flow-engine';
import { useEffect, useState } from 'react';
import type { WorkspaceRow, WorkspaceTrip } from '../../../../shared/workspace';
import { LOGISTICS_RECORDS_CHANGED } from './events';
import type { WorkspaceViewHost } from './viewHost';

export function reexportLinks(trip: WorkspaceTrip | undefined, runId: string) {
  const vehicles = trip?.vehicles ?? [];
  const sources = new Set(vehicles.find((vehicle) => vehicle.id === runId)?.sourceIds);
  return vehicles.flatMap((vehicle) => {
    const from = sources.has(vehicle.id);
    if (!from && !vehicle.sourceIds.includes(runId)) return [];
    const plate = vehicle.registration_number ? ' ' + vehicle.registration_number : '';
    return [{ id: vehicle.id, title: (from ? 'Реэкспорт из ТС' : 'Реэкспорт в ТС') + plate }];
  });
}

export async function fetchWorkspaceProcess(api: Pick<APIClient, 'resource'>, runId: string) {
  const response = await api.resource('logistics_work_items').list({
    workspaceGroupByRun: true,
    workspaceProcessRunId: runId,
    page: 1,
    pageSize: 1,
    fields: [
      'id',
      'registration_number',
      'transport_type',
      'departure_city_name',
      'manager_name',
      'declarant_name',
      'manager_names',
      'declarant_names',
      'shipment_number',
      'status',
      'chinese_client_name',
      'invoice_number',
      'invoice_value',
      'customs_payments_amount',
      'application_number',
      'declaration_number',
    ],
  });
  const result = response.data as { data: WorkspaceRow[]; meta?: { workspace?: { trips?: WorkspaceTrip[] } } };
  const trip = result.meta?.workspace?.trips?.find((item) => item.runIds.includes(runId));
  if (!trip || !Array.isArray(result.data)) throw new Error('Процесс недоступен');
  return { trip, rows: result.data };
}

export function useWorkspaceProcess(host: WorkspaceViewHost, runId: string, watchQuickEdits = false) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    runId: string;
    data?: Awaited<ReturnType<typeof fetchWorkspaceProcess>>;
    error?: boolean;
  }>({ runId });
  useEffect(() => {
    let active = true;
    const refresh = () => setRevision((value) => value + 1);
    const emitter = host.flowEngine.emitter;
    const onDirty = ({ dataSourceKey, resourceNames }: { dataSourceKey?: string; resourceNames?: string[] }) => {
      if (
        dataSourceKey === 'main' &&
        resourceNames?.some((name) => ['logistics_work_items', 'shipments', 'transport_runs'].includes(name))
      )
        refresh();
    };
    emitter.on(LOGISTICS_RECORDS_CHANGED, refresh);
    if (watchQuickEdits) emitter.on(DATA_SOURCE_DIRTY_EVENT, onDirty);
    async function load() {
      try {
        const data = await fetchWorkspaceProcess(host.context.api, runId);
        if (active) setState({ runId, data });
      } catch {
        if (active) setState((last) => ({ runId, data: last.runId === runId ? last.data : undefined, error: true }));
      }
    }
    load();
    return () => {
      active = false;
      emitter.off(LOGISTICS_RECORDS_CHANGED, refresh);
      if (watchQuickEdits) emitter.off(DATA_SOURCE_DIRTY_EVENT, onDirty);
    };
  }, [host, runId, revision, watchQuickEdits]);
  return {
    ...(state.runId === runId ? state : {}),
    retry: () => {
      setState((last) => ({ ...last, error: false }));
      setRevision((value) => value + 1);
    },
  };
}
