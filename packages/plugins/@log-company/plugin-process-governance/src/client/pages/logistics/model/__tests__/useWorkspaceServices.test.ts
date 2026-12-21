/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ActionModel } from '@nocobase/client';
import { act, renderHook, screen } from '@testing-library/react';
import { App } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceRunModal, useWorkspaceShipmentModal } from '../useWorkspaceServices';

const state = vi.hoisted(() => ({
  api: {},
  getRuns: vi.fn(),
  getRun: vi.fn(),
  getShipment: vi.fn(),
  canUpdateShipment: vi.fn(),
  getReferenceData: vi.fn(),
  canUpdateRun: vi.fn(),
  refresh: vi.fn(),
  canCreateRun: true,
  canViewRuns: false,
}));

vi.mock('@nocobase/client', () => ({ useAPIClient: () => state.api }));
vi.mock('../../api/LogisticsService', () => ({
  LogisticsService: class {
    getRun = state.getRun;
    getShipment = state.getShipment;
    getRuns = state.getRuns;
    getReferenceData = state.getReferenceData;
  },
}));
vi.mock('../useLogisticsPermissions', () => ({ useLogisticsPermissions: () => state }));

const action = {
  context: { record: { id: '42:15' }, blockModel: { resource: { refresh: state.refresh } } },
} as unknown as ActionModel;

describe('workspace run modal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.canCreateRun = true;
    state.canViewRuns = false;
    state.getRuns.mockResolvedValue([{ id: '42' }]);
    state.getRun.mockResolvedValue({ id: '42' });
    state.getReferenceData.mockResolvedValue({ companies: [] });
    state.canUpdateRun.mockReturnValue(true);
  });

  it('creates a new run without inheriting the surrounding workspace row', async () => {
    const { result } = renderHook(() => useWorkspaceRunModal(action, 'create'));
    expect(result.current.canOpen).toBe(true);
    await act(async () => result.current.openModal());
    expect(state.getRun).not.toHaveBeenCalled();
    expect(result.current.modal).toMatchObject({ open: true, run: null, runs: [{ id: '42' }] });
    state.getRuns.mockResolvedValueOnce([{ id: '42' }, { id: '43' }]);
    await act(async () => result.current.modal.onChanged());
    expect(result.current.modal.runs).toHaveLength(2);
    expect(state.refresh).toHaveBeenCalledOnce();
  });

  it.each(['run', 'shipments'] as const)('loads only the selected run in %s mode', async (mode) => {
    state.canCreateRun = false;
    const { result } = renderHook(() => useWorkspaceRunModal(action, mode));
    expect(result.current.canOpen).toBe(true);
    expect(state.canUpdateRun).toHaveBeenCalledWith('42');
    await act(async () => result.current.openModal());
    expect(state.getRun).toHaveBeenCalledWith('42');
    expect(result.current.modal.run).toEqual({ id: '42' });
    expect(result.current.modal.open).toBe(true);
  });

  it('ignores a previous row loading after another run was opened', async () => {
    let finish!: () => void;
    state.getRun
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = () => resolve({ id: '42' });
        }),
      )
      .mockResolvedValueOnce({ id: '55' });
    const another = { context: { record: { id: '55:15' } } } as unknown as ActionModel;
    const { result, rerender } = renderHook((model: ActionModel) => useWorkspaceRunModal(model, 'run'), {
      initialProps: action,
    });
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.openModal();
    });
    rerender(another);
    await act(async () => result.current.openModal());
    await act(async () => {
      finish();
      await pending;
    });
    expect(result.current.modal.run).toEqual({ id: '55' });
    expect(result.current.modal.open).toBe(true);
    expect(result.current.loading).toBe(false);
  });

  it('keeps a late shipment response from replacing the current workspace selection', async () => {
    let finish!: () => void;
    state.getShipment
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = () => resolve({ id: '15' });
        }),
      )
      .mockResolvedValueOnce({ id: '21' });
    state.canUpdateShipment.mockReturnValue(true);
    const another = { context: { record: { id: '55:21' } } } as unknown as ActionModel;
    const { result, rerender } = renderHook(useWorkspaceShipmentModal, { initialProps: action });
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.openModal();
    });
    rerender(another);
    await act(async () => result.current.openModal());
    await act(async () => {
      finish();
      await pending;
    });
    expect(result.current.modal.shipment).toEqual({ id: '21' });
    expect(result.current.modal.canSave).toBe(true);
    expect(state.canUpdateShipment).toHaveBeenLastCalledWith('21');
  });

  it('warns about a failed refresh after saving a shipment without inviting a second submission', async () => {
    state.getShipment.mockResolvedValueOnce({ id: '15' });
    state.refresh.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useWorkspaceShipmentModal(action), { wrapper: App });
    await act(async () => result.current.openModal());
    expect(result.current.modal.open).toBe(true);
    await act(async () => result.current.modal.onSaved());
    expect(result.current.modal.open).toBe(false);
    expect(state.refresh).toHaveBeenCalledOnce();
    expect(await screen.findByText(/сохранена.*обновить/i)).toBeTruthy();
    expect(screen.queryByText('Поставка обновлена')).toBeNull();
  });

  it('keeps creation, viewing and editing independent', () => {
    state.canUpdateRun.mockReturnValue(false);
    const { result, rerender } = renderHook(() => useWorkspaceRunModal(action, 'run'));
    expect(result.current.canOpen).toBe(false);
    state.canViewRuns = true;
    rerender();
    expect(result.current.canOpen).toBe(true);
    state.canCreateRun = false;
    expect(renderHook(() => useWorkspaceRunModal(action, 'create')).result.current.canOpen).toBe(false);
  });
});
