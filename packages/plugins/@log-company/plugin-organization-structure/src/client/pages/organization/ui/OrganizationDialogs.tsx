/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App } from 'antd';
import React from 'react';
import { useOrganizationTranslation } from '../../../shared/lib';
import { DepartmentManagerAssignmentError } from '../api/organizationStructureService';
import type { Identifier, OrganizationPermissions } from '../model/types';
import type { useOrganizationDialogs } from '../model/useOrganizationDialogs';
import type { OrganizationStructureState } from '../model/useOrganizationStructure';
import { AssignEmployeeModal } from './AssignEmployeeModal';
import { CreateEmployeeModal } from './CreateEmployeeModal';
import { DepartmentFormModal } from './DepartmentFormModal';
import { UserDetailsModal } from './DetailsModals';
import { EditEmployeeRolesModal } from './EditEmployeeRolesModal';
import { AddEmployeesModal, ManagerModal } from './ManageEmployeesModal';
import { MoveDepartmentModal } from './MoveDepartmentModal';
import { TerminateEmployeeModal } from './TerminateEmployeeModal';

interface OrganizationDialogsProps {
  state: OrganizationStructureState;
  dialogs: ReturnType<typeof useOrganizationDialogs>;
  permissions: OrganizationPermissions;
  onLocate: (departmentId: Identifier, employeeId?: Identifier) => void;
  onTerminated: (employeeId: Identifier) => void;
  onError: (error: unknown) => void;
}

export function OrganizationDialogs({
  state,
  dialogs,
  permissions,
  onLocate,
  onTerminated,
  onError,
}: OrganizationDialogsProps) {
  const { t } = useOrganizationTranslation();
  const { message } = App.useApp();
  const { departments, mutationLoading: loading, service } = state;
  const {
    departmentForm,
    moveDepartment,
    assignEmployee,
    createEmployee,
    addEmployees,
    manager,
    userDetails,
    editRoles,
    terminate,
  } = dialogs;
  const department = departmentForm.target?.department;
  const employeeToTerminate = terminate.target;
  const employeeToEditRoles = editRoles.target;

  const save = async (operation: () => Promise<void>) => {
    try {
      await operation();
    } catch (error) {
      if (error instanceof DepartmentManagerAssignmentError) {
        onLocate(error.departmentId);
        throw error;
      }
      onError(error);
    }
  };

  return (
    <>
      {employeeToTerminate && (
        <TerminateEmployeeModal
          key={employeeToTerminate.id}
          employee={employeeToTerminate}
          service={service}
          onClose={terminate.close}
          onSubmit={async (transfers) => {
            await state.terminateEmployee(employeeToTerminate.id, transfers);
            message.success(t('notifications.employeeTerminated'));
            if (assignEmployee.target?.id === employeeToTerminate.id) assignEmployee.close();
            if (userDetails.target?.id === employeeToTerminate.id) userDetails.close();
            dialogs.members.close();
            terminate.close();
            onTerminated(employeeToTerminate.id);
          }}
        />
      )}
      <DepartmentFormModal
        open={departmentForm.isOpen}
        loading={loading}
        service={service}
        departments={departments}
        department={department}
        initialParentId={departmentForm.target?.initialParentId}
        canAssignManager={permissions.canAssignManager(department?.id)}
        onClose={departmentForm.close}
        onSubmit={(input) =>
          save(async () => {
            let departmentId: Identifier;
            if (department) {
              await state.updateDepartment(department.id, input.title, input.managerId);
              departmentId = department.id;
            } else {
              departmentId = await state.createDepartment(input);
            }
            message.success(t(department ? 'notifications.departmentUpdated' : 'notifications.departmentCreated'));
            if (departmentForm.close()) onLocate(departmentId);
          })
        }
      />
      <MoveDepartmentModal
        open={moveDepartment.isOpen}
        loading={loading}
        department={moveDepartment.target}
        departments={departments}
        onClose={moveDepartment.close}
        onSubmit={(parentId) =>
          save(async () => {
            if (!moveDepartment.target) return;
            await state.moveDepartment(moveDepartment.target.id, parentId);
            message.success(t('notifications.departmentMoved'));
            if (moveDepartment.close()) onLocate(moveDepartment.target.id);
          })
        }
      />
      <AssignEmployeeModal
        open={assignEmployee.isOpen}
        loading={loading}
        employee={assignEmployee.target}
        departments={departments}
        onClose={assignEmployee.close}
        onSubmit={(departmentId, move) =>
          save(async () => {
            if (!assignEmployee.target) return;
            await state.assignEmployee(assignEmployee.target.id, departmentId, move);
            message.success(t(move ? 'notifications.employeeMoved' : 'notifications.employeeAssigned'));
            if (assignEmployee.close()) onLocate(departmentId, assignEmployee.target.id);
          })
        }
      />
      <CreateEmployeeModal
        open={createEmployee.isOpen}
        loading={loading}
        onClose={createEmployee.close}
        onSubmit={(input) =>
          save(async () => {
            const passwordSetupEmailQueued = await state.createEmployee(input);
            createEmployee.close();
            if (passwordSetupEmailQueued) {
              message.success(t('notifications.employeeCreated'));
            } else {
              message.warning(t('notifications.employeeCreatedEmailFailed'));
            }
          })
        }
      />
      <AddEmployeesModal
        open={addEmployees.isOpen}
        loading={loading}
        service={service}
        department={addEmployees.target}
        onClose={addEmployees.close}
        onSubmit={(employeeIds) =>
          save(async () => {
            if (!addEmployees.target) return;
            await state.addEmployees(addEmployees.target.id, employeeIds);
            message.success(t('notifications.employeesAdded'));
            addEmployees.close();
          })
        }
      />
      <ManagerModal
        open={manager.isOpen}
        loading={loading}
        service={service}
        department={manager.target}
        onClose={manager.close}
        onSubmit={(employeeId) =>
          save(async () => {
            if (!manager.target) return;
            await state.assignManager(manager.target.id, employeeId);
            message.success(t('notifications.managerUpdated'));
            manager.close();
          })
        }
      />
      <UserDetailsModal employee={userDetails.target} onClose={userDetails.close} />
      {employeeToEditRoles && (
        <EditEmployeeRolesModal
          key={employeeToEditRoles.id}
          employeeId={employeeToEditRoles.id}
          employeeName={employeeToEditRoles.nickname}
          service={service}
          onClose={editRoles.close}
          onSave={async (roleNames, expectedRoleNames) => {
            await service.updateEmployeeRoles(employeeToEditRoles.id, roleNames, expectedRoleNames);
            await state.refreshAll();
            editRoles.close();
            message.success('Роли сотрудника обновлены');
          }}
        />
      )}
    </>
  );
}
