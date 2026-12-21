/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOrganizationStructure } from '../useOrganizationStructure';

const { api, users, departments, t } = vi.hoisted(() => {
  const users = { list: vi.fn(), destroy: vi.fn() };
  const departments = { list: vi.fn(), create: vi.fn(), add: vi.fn(), update: vi.fn() };
  return {
    api: { resource: (name: string) => (name === 'users' ? users : departments) },
    users,
    departments,
    t: (key: string) => key,
  };
});

vi.mock('@nocobase/client', () => ({ useAPIClient: () => api }));
vi.mock('../../../../shared/lib', () => ({ useOrganizationTranslation: () => ({ t }) }));

const allowed = { canViewDepartments: true, canViewUsers: true };
const afterSearch = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });

describe('useOrganizationStructure', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    departments.list.mockResolvedValue({ data: [{ id: '1', title: 'Отдел' }] });
    users.list.mockResolvedValue({ data: [{ id: '2', nickname: 'Сотрудник' }] });
    users.destroy.mockResolvedValue({ data: 1 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('skips unavailable lists on mount and refresh and forgets employees after a permission change', async () => {
    const { result, rerender } = renderHook(useOrganizationStructure, {
      initialProps: { ...allowed, canViewDepartments: false },
    });
    await afterSearch();
    await act(async () => result.current.refreshAll());
    expect(departments.list).not.toHaveBeenCalled();
    expect(users.list).not.toHaveBeenCalled();
    rerender(allowed);
    await afterSearch();
    expect(result.current.employees[0].id).toBe('2');
    rerender({ ...allowed, canViewUsers: false });
    await afterSearch();
    await act(async () => result.current.refreshAll());
    expect(result.current.departments[0].id).toBe('1');
    expect(result.current.employees).toEqual([]);
    expect(users.list).toHaveBeenCalledOnce();
  });

  it('preserves all managers when an existing co-manager is selected in either dialog', async () => {
    departments.list.mockResolvedValue({ data: [{ id: '1', owners: [{ id: '2' }, { id: '3' }] }] });
    const { result } = renderHook(() => useOrganizationStructure(allowed));
    await afterSearch();
    await act(async () => result.current.updateDepartment('1', 'Склад', '3'));
    await act(async () => result.current.assignManager('1', '2'));
    await act(async () => result.current.assignManager('1', '3'));
    expect(departments.add).not.toHaveBeenCalled();
    expect(departments.update).toHaveBeenCalledOnce();
    expect(departments.update).toHaveBeenCalledWith({ filterByTk: '1', values: { title: 'Склад' } });

    await act(async () => result.current.assignManager('1', null));
    expect(departments.update).toHaveBeenLastCalledWith({ filterByTk: '1', values: { owners: [] } });
  });

  it('does not reintroduce a dismissed member when an earlier tree request finishes late', async () => {
    let finish: ((response: unknown) => void) | undefined;
    departments.list.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result } = renderHook(() => useOrganizationStructure(allowed));
    await act(async () => result.current.terminateEmployee('2'));
    await act(async () => finish?.({ data: [{ id: '1', members: [{ id: '2' }] }] }));
    expect(result.current.departments[0].members).toEqual([]);
    expect(result.current.structureLoading).toBe(false);
  });

  it('discards the previous page even when it arrives during the new search debounce', async () => {
    users.list.mockResolvedValueOnce({ data: { data: [{ id: '1' }], meta: { page: 1, totalPage: 2 } } });
    let finish: ((response: unknown) => void) | undefined;
    users.list.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result } = renderHook(() => useOrganizationStructure(allowed));
    await afterSearch();
    expect(result.current.hasMoreEmployees).toBe(true);
    let loading: Promise<void>;
    act(() => {
      loading = result.current.loadMoreEmployees();
    });
    expect(users.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    act(() => result.current.setEmployeeSearch('Сотрудник'));
    await act(async () => {
      finish?.({ data: [{ id: '3' }] });
      await loading;
    });
    expect(result.current.employees.map(({ id }) => id)).not.toContain('3');
    expect(result.current.hasMoreEmployees).toBe(false);
    await afterSearch();
    expect(result.current.employees.map(({ id }) => id)).toEqual(['2']);
  });

  it('refreshes the latest employee filter after a slow mutation', async () => {
    let finish: ((response: unknown) => void) | undefined;
    users.destroy.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result } = renderHook(() => useOrganizationStructure(allowed));
    await afterSearch();
    let dismissal: Promise<void>;
    act(() => {
      dismissal = result.current.terminateEmployee('2');
    });
    act(() => result.current.setEmployeeFilter('unassigned'));
    await afterSearch();
    await act(async () => {
      finish?.({ data: 1 });
      await dismissal;
    });
    expect(users.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ filter: { 'departments.id': { $empty: true } } }),
    );
  });

  it('returns the created id, retains pending state and refreshes after a partial failure', async () => {
    let rejectDismissal: ((reason: Error) => void) | undefined;
    const failure = new Error('conflict');
    users.destroy.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectDismissal = reject;
      }),
    );
    departments.create.mockResolvedValueOnce({ data: { id: '8' } });
    const { result } = renderHook(() => useOrganizationStructure(allowed));
    await afterSearch();
    let dismissal: Promise<void>;
    act(() => {
      dismissal = result.current.terminateEmployee('2');
    });
    await act(async () => {
      await expect(result.current.createDepartment({ title: 'Отдел', parentId: null })).resolves.toBe('8');
    });
    expect(result.current.mutationLoading).toBe(true);
    await act(async () => {
      rejectDismissal?.(failure);
      await expect(dismissal).rejects.toBe(failure);
    });
    expect(result.current.mutationLoading).toBe(false);
    expect(departments.list).toHaveBeenCalledTimes(3);
  });
});
