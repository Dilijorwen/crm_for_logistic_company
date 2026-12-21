/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DepartmentManagerAssignmentError, normalizeDepartment } from '../../api/organizationStructureService';
import type { EmployeeSidebar } from '../EmployeeSidebar';
import type { OrganizationCanvas } from '../OrganizationCanvas';
import { OrganizationStructurePage } from '../OrganizationStructurePage';

vi.mock('../../../../shared/lib', () => ({ useOrganizationTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../model/useOrganizationPermissions', () => ({ useOrganizationPermissions: () => permissions }));
vi.mock('../../model/useOrganizationStructure', () => ({ useOrganizationStructure: () => state }));
vi.mock('../DepartmentSidebar', () => ({ DepartmentSidebar: () => null }));
vi.mock('../EmployeeSidebar', () => ({
  EmployeeSidebar: ({ onLocate }: React.ComponentProps<typeof EmployeeSidebar>) => (
    <button onClick={() => onLocate('1', '8')}>Найти сотрудника</button>
  ),
}));
vi.mock('../OrganizationCanvas', () => ({
  OrganizationCanvas: (props: React.ComponentProps<typeof OrganizationCanvas>) => (
    <>
      <output>{props.focusTarget?.employeeId ?? props.focusTarget?.departmentId ?? '—'}</output>
      <button onClick={props.onCreateRoot}>Создать отдел</button>
      <button onClick={() => props.onDelete(props.departments[0])}>Удалить отдел</button>
      <button onClick={() => props.onShowMembers(props.departments[0])}>Участники</button>
      {props.departments.map((department) => (
        <button key={department.id} onClick={() => props.onMove(department)}>
          Перенести {department.title}
        </button>
      ))}
    </>
  ),
}));

const permissions = {
  canViewDepartments: true,
  canViewUsers: true,
  canAssignManager: (id?: string) => !id,
  canEditEmployeeRoles: () => false,
  canMoveEmployee: () => false,
  canRemoveEmployee: () => false,
  canTerminateEmployee: (id: string) => id === '8',
};

const state = {
  departments: [
    normalizeDepartment({ id: '1', title: 'Отдел А', members: [{ id: '8', nickname: 'Иван' }] }),
    normalizeDepartment({ id: '2', title: 'Отдел Б' }),
  ],
  mutationLoading: false,
  createDepartment: vi.fn(),
  deleteDepartment: vi.fn(),
  moveDepartment: vi.fn(),
  terminateEmployee: vi.fn(),
  service: {
    getChatOwnershipTransfers: vi.fn(),
    searchEmployees: vi.fn().mockResolvedValue([{ id: '8', nickname: 'Иван' }]),
  },
};

function renderPage() {
  render(
    <App>
      <OrganizationStructurePage />
    </App>,
  );
}

describe('OrganizationStructurePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permissions.canViewDepartments = true;
  });

  it('does not render the directory or its actions when department access is denied', () => {
    permissions.canViewDepartments = false;
    renderPage();
    expect(screen.getByText('errors.noDepartmentAccess')).toBeInTheDocument();
    expect(screen.queryByText('Участники')).not.toBeInTheDocument();
  });

  it.each([
    ['Отдел А', '1'],
    ['Отдел Б', '2'],
  ])('keeps the new move dialog for %s and its focus when a cancelled dialog finishes saving', async (title, id) => {
    let finish!: () => void;
    state.moveDepartment.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    renderPage();
    fireEvent.click(screen.getByText('Перенести Отдел А'));
    fireEvent.click(screen.getByText('common.save'));
    await waitFor(() => expect(state.moveDepartment).toHaveBeenCalledWith('1', null));
    fireEvent.click(screen.getByText('common.cancel'));
    fireEvent.click(screen.getByText('Найти сотрудника'));
    fireEvent.click(screen.getByText(`Перенести ${title}`));
    await act(async () => finish());

    expect(screen.getByRole('status')).toHaveTextContent('8');
    fireEvent.click(screen.getByText('common.save'));
    await waitFor(() => expect(state.moveDepartment).toHaveBeenCalledTimes(2));
    expect(state.moveDepartment).toHaveBeenLastCalledWith(id, null);
    expect(screen.getByRole('status')).toHaveTextContent(id);
  });

  it('keeps the move dialog open and the employee selected when the server rejects the move', async () => {
    state.moveDepartment.mockRejectedValueOnce(new Error('Ошибка сохранения'));
    renderPage();
    fireEvent.click(screen.getByText('Найти сотрудника'));
    fireEvent.click(screen.getByText('Перенести Отдел Б'));
    fireEvent.click(screen.getByText('common.save'));
    await screen.findByText('errors.mutation');
    expect(screen.getByRole('status')).toHaveTextContent('8');
    fireEvent.click(screen.getByText('common.save'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('2'));
  });

  it('clears focus on a deleted department only after confirmation', async () => {
    renderPage();
    fireEvent.click(screen.getByText('Найти сотрудника'));
    fireEvent.click(screen.getByText('Удалить отдел'));
    expect(state.deleteDepartment).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('8');
    fireEvent.click(screen.getByText('common.delete'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('—'));
    expect(state.deleteDepartment).toHaveBeenCalledWith('1');
  });

  it('preserves the created department id when retrying after partial success', async () => {
    state.createDepartment.mockRejectedValueOnce(new DepartmentManagerAssignmentError('3')).mockResolvedValueOnce('3');
    renderPage();
    fireEvent.click(screen.getByText('Создать отдел'));
    fireEvent.change(screen.getByLabelText('departments.name'), { target: { value: 'Склад' } });
    fireEvent.mouseDown(screen.getByLabelText('validation.employeeRequired', { selector: 'input' }));
    fireEvent.click(await screen.findByText('Иван'));
    fireEvent.click(screen.getByText('common.create'));
    await screen.findByText(/Отдел создан/);
    expect(screen.getByRole('status')).toHaveTextContent('3');
    fireEvent.click(screen.getByText('common.save'));
    await waitFor(() =>
      expect(state.createDepartment).toHaveBeenLastCalledWith({
        title: 'Склад',
        parentId: null,
        managerId: '8',
        createdDepartmentId: '3',
      }),
    );
  });

  it('passes explicit chat transfers and clears employee focus and the member list only after dismissal', async () => {
    state.service.getChatOwnershipTransfers.mockResolvedValue([
      { chatId: '9', title: 'Заказы', candidates: [{ memberId: '10', name: 'Пётр' }] },
    ]);
    state.terminateEmployee.mockRejectedValueOnce(new Error('Ошибка сохранения')).mockResolvedValueOnce(undefined);
    renderPage();
    fireEvent.click(screen.getByText('Найти сотрудника'));
    fireEvent.click(screen.getByText('Участники'));
    fireEvent.click(screen.getByRole('button', { name: 'common.actions Иван' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'employees.terminate' }));
    const submit = await screen.findByRole('button', { name: 'employees.terminate' });
    const modal = submit.closest<HTMLElement>('[role="dialog"]');
    if (!modal) throw new Error('Не открыто окно увольнения');
    const dialog = within(modal);
    expect(submit).toBeDisabled();
    fireEvent.mouseDown(await dialog.findByRole('combobox'));
    fireEvent.click(screen.getByText('Пётр'));
    fireEvent.click(submit);
    await dialog.findByRole('alert');
    expect(state.terminateEmployee).toHaveBeenCalledWith('8', [{ chatId: '9', memberId: '10' }]);
    expect(screen.getByRole('status')).toHaveTextContent('8');
    expect(screen.getByText('employees.members: Отдел А')).toBeInTheDocument();
    expect(dialog.getByText('Пётр')).toBeInTheDocument();

    fireEvent.click(dialog.getByText('Обновить'));
    fireEvent.mouseDown(await dialog.findByRole('combobox'));
    fireEvent.click(screen.getByText('Пётр'));
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByText('employees.members: Отдел А')).not.toBeInTheDocument());
    expect(submit).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('—');
  });
});
