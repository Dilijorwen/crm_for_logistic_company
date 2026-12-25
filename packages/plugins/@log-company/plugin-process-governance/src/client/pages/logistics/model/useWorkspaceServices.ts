/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient, type ActionModel } from '@nocobase/client';
import { App } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiErrorMessage } from '../api/apiResponse';
import { LogisticsService } from '../api/LogisticsService';
import type { LogisticsReferenceData } from './types';
import { useLogisticsPermissions } from './useLogisticsPermissions';
import { logisticsWorkspaceRecordIds } from './workspaceRecord';

export type RunActionMode = 'create' | 'run' | 'shipments';

export function emptyReferenceData(): LogisticsReferenceData {
  return {
    chineseClients: [],
    companies: [],
    contracts: [],
    customsWarehouses: [],
    departureCities: [],
    users: [],
    declarants: [],
  };
}

interface RefreshableWorkspace {
  refresh?: () => Promise<unknown>;
}

export async function refreshWorkspace(model: ActionModel): Promise<void> {
  const blockModel = model.context.blockModel as { resource?: RefreshableWorkspace } | undefined;
  if (typeof blockModel?.resource?.refresh === 'function') {
    await blockModel.resource.refresh();
  }
}

export function workspaceIds(model: ActionModel) {
  return logisticsWorkspaceRecordIds(model.context.record);
}

export function useWorkspaceServices() {
  const api = useAPIClient();
  const service = useMemo(() => new LogisticsService(api), [api]);
  const permissions = useLogisticsPermissions();
  return { api, service, permissions };
}

function useWorkspaceModal<T>(owner: string | undefined, load: (id: string) => Promise<T>, fallback: string) {
  const { message } = App.useApp();
  const active = useRef<symbol>();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<T>();
  const onClose = useCallback(() => {
    active.current = undefined;
    setLoading(false);
    setData(undefined);
  }, []);

  useEffect(() => {
    onClose();
    return () => {
      active.current = undefined;
    };
  }, [owner, onClose]);

  const openModal = useCallback(async () => {
    if (!owner) return;
    const request = Symbol();
    active.current = request;
    setLoading(true);
    try {
      const loaded = await load(owner);
      if (active.current === request) setData(loaded);
    } catch (reason) {
      if (active.current === request) message.error(apiErrorMessage(reason, fallback));
    } finally {
      if (active.current === request) setLoading(false);
    }
  }, [owner, load, message, fallback]);

  return { data, setData, loading, openModal, onClose };
}

export function useWorkspaceRunModal(model: ActionModel, mode: RunActionMode) {
  const { service, permissions } = useWorkspaceServices();
  const creating = mode === 'create';
  const runId = creating ? undefined : workspaceIds(model)?.runId;
  const canOpen = creating
    ? permissions.canCreateRun
    : Boolean(runId && (permissions.canViewRuns || permissions.canUpdateRun(runId)));
  const load = useCallback(async () => {
    const [run, runs, referenceData] = await Promise.all([
      runId ? service.getRun(runId) : null,
      service.getRuns(),
      service.getReferenceData(),
    ]);
    return { run, runs, referenceData };
  }, [runId, service]);
  const { data, setData, loading, openModal, onClose } = useWorkspaceModal(
    canOpen ? mode + ':' + (runId ?? '') : undefined,
    load,
    creating ? 'Не удалось открыть форму ТС' : 'Не удалось открыть ТС',
  );

  const onChanged = useCallback(async () => {
    const runs = await service.getRuns();
    setData((current) => (current && current === data ? { ...current, runs } : current));
    await refreshWorkspace(model);
  }, [data, model, service, setData]);

  return {
    loading,
    canOpen,
    openModal,
    modal: {
      open: !!data,
      run: data?.run ?? null,
      runs: data?.runs ?? [],
      referenceData: data?.referenceData ?? emptyReferenceData(),
      service,
      permissions,
      onClose,
      onChanged,
    },
  };
}

export function useWorkspaceShipmentModal(model: ActionModel) {
  const { message } = App.useApp();
  const { service, permissions } = useWorkspaceServices();
  const shipmentId = workspaceIds(model)?.shipmentId ?? undefined;
  const load = useCallback(
    async (id: string) => {
      const [shipment, referenceData] = await Promise.all([service.getShipment(id), service.getReferenceData()]);
      return { shipment, referenceData };
    },
    [service],
  );
  const { data, loading, openModal, onClose } = useWorkspaceModal(shipmentId, load, 'Не удалось открыть поставку');

  const onSaved = useCallback(async () => {
    onClose();
    try {
      await refreshWorkspace(model);
    } catch {
      message.warning('Поставка сохранена, но не удалось обновить рабочий список. Обновите страницу.');
      return;
    }
    message.success('Поставка обновлена');
  }, [message, model, onClose]);

  return {
    loading,
    canOpen: !!shipmentId,
    openModal,
    modal: {
      open: !!data,
      shipment: data?.shipment ?? null,
      referenceData: data?.referenceData ?? emptyReferenceData(),
      service,
      canSave: data ? permissions.canUpdateShipment(data.shipment.id) : false,
      onClose,
      onSaved,
    },
  };
}
