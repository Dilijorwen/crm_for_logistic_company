/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';

const { apiClient, resource, routeKey } = vi.hoisted(() => {
  const resource = vi.fn();
  return { apiClient: { resource }, resource, routeKey: { value: undefined as string | undefined } };
});

vi.mock('@nocobase/client', () => {
  const collection = {
    name: 'transport_runs',
    getField: () => ({ uiSchema: { enum: [{ value: 'queue', label: 'В очереди' }] } }),
  };
  return {
    css: () => 'process-tree-test',
    useAPIClient: () => apiClient,
    useCollection: () => null,
    useCollectionManager: () => ({ getCollection: () => collection }),
    useCollectionRecord: () => null,
    useCurrentPopupRecord: () => null,
    useDataBlockProps: () => null,
    useFormBlockContext: () => null,
    useRecord: () => null,
  };
});

vi.mock('../../../../shared/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../shared/lib')>()),
  getInnermostRouteFilterByTk: () => routeKey.value,
}));

import { resolveTreeRecordUrl, RunTreeBlock } from '../RunTreeBlock';

interface RunNode {
  id: string;
  run_number: number;
  registration_number_input: string;
  createdAt: string;
}

const nodes: Record<string, RunNode> = {
  a: { id: 'a', run_number: 1, registration_number_input: 'А 101 КМ', createdAt: '2026-09-01T00:00:00Z' },
  b: { id: 'b', run_number: 2, registration_number_input: 'А 102 КМ', createdAt: '2026-09-02T00:00:00Z' },
  e: { id: 'e', run_number: 3, registration_number_input: 'А 103 КМ', createdAt: '2026-09-03T00:00:00Z' },
  c: { id: 'c', run_number: 4, registration_number_input: 'А 104 КМ', createdAt: '2026-09-04T00:00:00Z' },
};

const parents: Record<string, string[]> = { a: [], b: [], e: ['a', 'b'], c: ['e'] };
const children: Record<string, string[]> = { a: ['e'], b: ['e'], e: ['c'], c: [] };

function response<T>(data: T) {
  return { data: { data } };
}

describe('RunTreeBlock for transport runs', () => {
  beforeEach(() => {
    resource.mockReset();
    routeKey.value = undefined;
  });

  function mockRunResources(history: unknown = []) {
    resource.mockImplementation((name: string, id?: string) => {
      if (name === 'transport_runs') {
        return { get: async () => response(nodes.e) };
      }
      if (name === 'transport_runs.parent_runs') {
        return { list: async () => response((parents[String(id)] || []).map((parentId) => nodes[parentId])) };
      }
      if (name === 'transport_runs.child_runs') {
        return { list: async () => response((children[String(id)] || []).map((childId) => nodes[childId])) };
      }
      if (name === 'transport_run_history') {
        return { list: async () => response(history) };
      }
      throw new Error(`Unexpected resource: ${name}`);
    });
  }

  it('shows one current run below both parents and repeats its child in each branch', async () => {
    mockRunResources();

    render(<RunTreeBlock entityKind="run" recordId="e" />);

    await waitFor(() => expect(screen.getAllByText('Текущее ТС')).toHaveLength(2));
    expect(screen.getByText('Дерево ТС')).toBeInTheDocument();
    expect(screen.getByText('А 101 КМ')).toBeInTheDocument();
    expect(screen.getByText('А 102 КМ')).toBeInTheDocument();
    expect(screen.getAllByText('А 103 КМ')).toHaveLength(2);
    expect(screen.getAllByText('А 104 КМ')).toHaveLength(2);
    expect(screen.getAllByText('А 103 КМ').every((item) => item.closest('button')?.disabled)).toBe(true);
    expect(screen.getByText('А 101 КМ').closest('button')).toBeEnabled();
    expect(screen.getByText('А 102 КМ').closest('button')).toBeEnabled();
    expect(screen.getAllByText('А 104 КМ').every((item) => !item.closest('button')?.disabled)).toBe(true);
    expect(screen.queryByText(/Статус:/)).not.toBeInTheDocument();
    expect(resource).toHaveBeenCalledWith('transport_runs.parent_runs', 'e');
    expect(resource).toHaveBeenCalledWith('transport_runs.child_runs', 'e');
    expect(resource.mock.calls.filter(([name, id]) => name === 'transport_runs.child_runs' && id === 'e')).toHaveLength(
      1,
    );
    expect(resource.mock.calls.filter(([name]) => name === 'transport_run_history')).toHaveLength(2);
  });

  it('retains the tree when the optional history omits its list', async () => {
    mockRunResources({ meta: {} });
    render(<RunTreeBlock entityKind="run" recordId="e" />);
    await waitFor(() => expect(screen.getAllByText('Текущее ТС')).toHaveLength(2));
    expect(screen.getAllByText('Автор связи не указан').length).toBeGreaterThan(0);
  });

  it('ignores a late response from a run when the view changes to a process with the same id', async () => {
    let finish!: () => void;
    const pending = new Promise((resolve) => {
      finish = () => resolve(response(nodes.e));
    });
    resource.mockImplementation((name: string) => {
      if (name === 'transport_runs') return { get: () => pending };
      if (name === 'customs_processes') {
        return { get: async () => response({ id: 'e', title: 'Процесс 1', status: 'queue' }) };
      }
      return { list: async () => response([]) };
    });
    const { rerender } = render(<RunTreeBlock entityKind="run" recordId="e" />);
    await waitFor(() => expect(resource).toHaveBeenCalledWith('transport_runs'));
    rerender(<RunTreeBlock entityKind="process" recordId="e" />);
    await screen.findByText('Процесс 1');

    await act(async () => finish());
    expect(screen.getByText('Процесс 1')).toBeInTheDocument();
    expect(screen.queryByText('А 103 КМ')).not.toBeInTheDocument();
    expect(resource).not.toHaveBeenCalledWith('transport_runs.child_runs', 'e');
  });

  it('uses the current popup route when the standalone block has no record context', async () => {
    routeKey.value = 'e';
    mockRunResources();

    render(<RunTreeBlock entityKind="run" />);

    await waitFor(() => expect(screen.getAllByText('Текущее ТС')).toHaveLength(2));
    expect(screen.queryByText('Сначала сохраните ТС, чтобы увидеть дерево связей.')).not.toBeInTheDocument();
  });

  it('builds a route to another run while preserving the current detail view', () => {
    expect(
      resolveTreeRecordUrl(
        'http://localhost:13000/admin/page/view/run-details/filterbytk/current-run?tab=relations',
        'parent/run',
      ),
    ).toBe('/admin/page/view/run-details/filterbytk/parent%2Frun?tab=relations');
  });
});
