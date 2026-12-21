/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { App, Flex, Result, Skeleton, Typography, theme } from 'antd';
import React, { useState } from 'react';
import { useOrganizationTranslation } from '../../../shared/lib';
import { apiErrorMessage } from '../api/apiResponse';
import { useOrganizationDialogs } from '../model/useOrganizationDialogs';
import { useOrganizationPermissions } from '../model/useOrganizationPermissions';
import { useOrganizationStructure } from '../model/useOrganizationStructure';
import type { FocusTarget, Identifier, OrganizationDepartment, OrganizationEmployee } from '../model/types';
import { DepartmentSidebar } from './DepartmentSidebar';
import { DepartmentMembersModal } from './DetailsModals';
import { EmployeeSidebar } from './EmployeeSidebar';
import { OrganizationCanvas } from './OrganizationCanvas';
import { OrganizationDialogs } from './OrganizationDialogs';
import './styles.less';

export function OrganizationStructurePage() {
  const { t } = useOrganizationTranslation();
  const { message, modal } = App.useApp();
  const { token } = theme.useToken();
  const permissions = useOrganizationPermissions();
  const state = useOrganizationStructure(permissions);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<Identifier | null>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const dialogs = useOrganizationDialogs();
  const membersDepartment = state.departments.find(({ id }) => id === dialogs.members.target) ?? null;
  const employeeActions = {
    onOpenEmployee: dialogs.userDetails.open,
    onEditEmployeeRoles: dialogs.editRoles.open,
    onMoveEmployee: dialogs.assignEmployee.open,
    onTerminateEmployee: dialogs.terminate.open,
  };

  const showMutationError = (error: unknown): void => {
    message.error(apiErrorMessage(error, t('errors.mutation')));
  };

  const locate = (departmentId: Identifier, employeeId?: Identifier): void => {
    setSelectedDepartmentId(departmentId);
    setFocusTarget({ departmentId, employeeId, revision: Date.now() });
  };

  const confirmRemoval = (title: string, content: string, okText: string, remove: () => Promise<void>): void => {
    modal.confirm({
      title,
      content,
      okText,
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove();
        } catch (error) {
          showMutationError(error);
          throw error;
        }
      },
    });
  };

  const confirmDeleteDepartment = (department: OrganizationDepartment): void => {
    confirmRemoval(
      t('departments.delete'),
      t('departments.deleteConfirm', { name: department.title }),
      t('common.delete'),
      async () => {
        await state.deleteDepartment(department.id);
        message.success(t('notifications.departmentDeleted'));
        setSelectedDepartmentId((current) => (current === department.id ? null : current));
        setFocusTarget((current) => (current?.departmentId === department.id ? null : current));
      },
    );
  };

  const confirmRemoveEmployee = (employee: OrganizationEmployee, department: OrganizationDepartment): void => {
    confirmRemoval(
      t('employees.remove'),
      t('employees.removeConfirm', { name: employee.nickname }),
      t('employees.remove'),
      async () => {
        await state.removeEmployee(employee.id, department.id);
        message.success(t('notifications.employeeRemoved'));
      },
    );
  };

  const assignManagerDirectly = async (
    employee: OrganizationEmployee,
    department: OrganizationDepartment,
  ): Promise<void> => {
    try {
      await state.assignManager(department.id, employee.id);
      message.success(t('notifications.managerUpdated'));
    } catch (error) {
      showMutationError(error);
    }
  };

  if (!permissions.canViewDepartments) {
    return <Result status="403" title={t('errors.noDepartmentAccess')} />;
  }

  return (
    <div className="lc-org-page" style={{ background: token.colorBgLayout }}>
      <header className="lc-org-page__header" style={{ background: token.colorBgContainer }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('page.title')}
        </Typography.Title>
      </header>
      {state.structureLoading && state.departments.length === 0 ? (
        <div className="lc-org-page__loading" aria-label={t('common.loading')}>
          <Skeleton active paragraph={{ rows: 10 }} />
        </div>
      ) : state.structureError && state.departments.length === 0 ? (
        <Result
          status="error"
          title={state.structureError}
          extra={<Typography.Link onClick={async () => state.refreshAll()}>{t('common.retry')}</Typography.Link>}
        />
      ) : (
        <Flex className="lc-org-layout">
          <EmployeeSidebar
            collapsed={leftCollapsed}
            employees={state.employees}
            search={state.employeeSearch}
            filter={state.employeeFilter}
            loading={state.employeesLoading}
            error={permissions.canViewUsers ? state.employeesError : t('errors.noUserAccess')}
            hasMore={state.hasMoreEmployees}
            permissions={permissions}
            onCollapsedChange={setLeftCollapsed}
            onSearchChange={state.setEmployeeSearch}
            onFilterChange={state.setEmployeeFilter}
            onLoadMore={state.loadMoreEmployees}
            onLocate={locate}
            onAssign={employeeActions.onMoveEmployee}
            onOpen={employeeActions.onOpenEmployee}
            onEditRoles={employeeActions.onEditEmployeeRoles}
            onTerminate={employeeActions.onTerminateEmployee}
            onCreate={() => dialogs.createEmployee.open()}
          />
          <OrganizationCanvas
            departments={state.departments}
            permissions={permissions}
            selectedDepartmentId={selectedDepartmentId}
            focusTarget={focusTarget}
            onSelect={locate}
            onCreateRoot={() => dialogs.departmentForm.open({ initialParentId: null })}
            onCreateChild={(department) => dialogs.departmentForm.open({ initialParentId: department.id })}
            onEdit={(department) => dialogs.departmentForm.open({ department, initialParentId: department.parentId })}
            onMove={dialogs.moveDepartment.open}
            onDelete={confirmDeleteDepartment}
            onAssignManager={dialogs.manager.open}
            onAddEmployees={dialogs.addEmployees.open}
            onShowMembers={(department) => dialogs.members.open(department.id)}
            {...employeeActions}
            onRemoveEmployee={confirmRemoveEmployee}
            onMakeManager={assignManagerDirectly}
          />
          <DepartmentSidebar
            collapsed={rightCollapsed}
            departments={state.departments}
            selectedDepartmentId={selectedDepartmentId}
            onCollapsedChange={setRightCollapsed}
            onLocate={locate}
          />
        </Flex>
      )}

      <OrganizationDialogs
        state={state}
        dialogs={dialogs}
        permissions={permissions}
        onLocate={locate}
        onTerminated={(id) => setFocusTarget((current) => (current?.employeeId === id ? null : current))}
        onError={showMutationError}
      />
      <DepartmentMembersModal
        department={membersDepartment}
        permissions={permissions}
        onClose={dialogs.members.close}
        {...employeeActions}
        onRemoveEmployee={(employee) => {
          if (membersDepartment) confirmRemoveEmployee(employee, membersDepartment);
        }}
        onMakeManager={(employee) => {
          if (membersDepartment) return assignManagerDirectly(employee, membersDepartment);
        }}
      />
    </div>
  );
}
