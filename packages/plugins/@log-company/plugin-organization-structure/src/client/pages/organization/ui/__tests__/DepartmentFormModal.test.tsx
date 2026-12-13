/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OrganizationStructureService, normalizeDepartment } from '../../api/organizationStructureService';
import { DepartmentFormModal } from '../DepartmentFormModal';

vi.mock('../../../../shared/lib', () => ({ useOrganizationTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../RemoteEmployeeSelect', () => ({
  RemoteEmployeeSelect: ({ value, onChange }: { value?: string; onChange: (id: string | null) => void }) => (
    <input aria-label="manager" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} />
  ),
}));

function fixture() {
  const resource = {
    create: vi.fn().mockResolvedValue({ data: { data: { id: '10', title: 'Новый' } } }),
    add: vi.fn(),
    update: vi.fn().mockResolvedValue({ data: { data: [{ id: '10' }] } }),
  };
  const api = { resource: vi.fn(() => resource) };
  const service = new OrganizationStructureService(api as unknown as APIClient);
  const department = normalizeDepartment({ id: '10', title: 'Отдел', owners: [{ id: '7' }, { id: '12' }] });
  const props = {
    open: true,
    loading: false,
    departments: [department],
    service,
    onClose: vi.fn(),
    canAssignManager: true,
  };
  return { resource, service, props, department, api };
}

describe('DepartmentFormModal', () => {
  it.each([false, true])(
    'omits hidden or unchanged managers when renaming (can assign = %s)',
    async (canAssignManager) => {
      const { props, service, resource, department } = fixture();
      render(
        <DepartmentFormModal
          {...props}
          department={department}
          canAssignManager={canAssignManager}
          onSubmit={(input) => service.updateDepartment(department.id, input.title, input.managerId)}
        />,
      );
      fireEvent.change(screen.getByLabelText('departments.name'), { target: { value: 'Склад' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
      });
      expect(resource.update).toHaveBeenCalledWith({ filterByTk: '10', values: { title: 'Склад' } });
      expect(resource.add).not.toHaveBeenCalled();
    },
  );

  it('only clears managers on an explicit removal', async () => {
    const { props, service, resource, department } = fixture();
    render(
      <DepartmentFormModal
        {...props}
        department={department}
        onSubmit={(input) => service.updateDepartment(department.id, input.title, input.managerId)}
      />,
    );
    fireEvent.change(screen.getByLabelText('manager'), { target: { value: '' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    });
    expect(resource.update).toHaveBeenCalledWith({ filterByTk: '10', values: { title: 'Отдел', owners: [] } });
  });

  it.each(['add', 'update'] as const)(
    'retries the manager assignment using the created department after failed %s',
    async (step) => {
      const { props, service, resource, api } = fixture();
      resource[step].mockRejectedValueOnce(new Error('offline'));
      render(
        <DepartmentFormModal
          {...props}
          onSubmit={async (input) => {
            await service.createDepartment(input);
          }}
        />,
      );
      fireEvent.change(screen.getByLabelText('departments.name'), { target: { value: 'Новый' } });
      fireEvent.change(screen.getByLabelText('manager'), { target: { value: '7' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'common.create' }));
      });
      expect(screen.getByRole('alert')).toHaveTextContent(/Отдел создан/);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
      });
      expect(resource.update).toHaveBeenCalledTimes(step === 'update' ? 2 : 1);
      expect(resource.create).toHaveBeenCalledTimes(1);
      expect(api.resource).toHaveBeenCalledWith('departments.members', '10');
      expect(resource.update).toHaveBeenLastCalledWith({ filterByTk: '10', values: { owners: [{ id: '7' }] } });
    },
  );
});
