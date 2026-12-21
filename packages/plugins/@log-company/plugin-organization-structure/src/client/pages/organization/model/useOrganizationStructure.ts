/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { useCallback, useMemo, useState } from 'react';
import { OrganizationStructureService } from '../api/organizationStructureService';
import { isDepartmentManager } from '../lib/departmentMembers';
import { useOrganizationDirectory, type DirectoryPermissions } from './useOrganizationDirectory';
import type { ChatOwnershipTransfer, CreateEmployeeInput, DepartmentMutationInput, Identifier } from './types';

export interface OrganizationStructureState extends ReturnType<typeof useOrganizationDirectory> {
  mutationLoading: boolean;
  service: OrganizationStructureService;
  createEmployee: (input: CreateEmployeeInput) => Promise<boolean>;
  createDepartment: (input: DepartmentMutationInput) => Promise<Identifier>;
  updateDepartment: (departmentId: Identifier, title: string, managerId?: Identifier | null) => Promise<void>;
  moveDepartment: (departmentId: Identifier, parentId: Identifier | null) => Promise<void>;
  deleteDepartment: (departmentId: Identifier) => Promise<void>;
  assignEmployee: (employeeId: Identifier, departmentId: Identifier, move: boolean) => Promise<void>;
  removeEmployee: (employeeId: Identifier, departmentId: Identifier) => Promise<void>;
  terminateEmployee: (employeeId: Identifier, transfers?: ChatOwnershipTransfer[]) => Promise<void>;
  addEmployees: (departmentId: Identifier, employeeIds: Identifier[]) => Promise<void>;
  assignManager: (departmentId: Identifier, employeeId: Identifier | null) => Promise<void>;
}

export function useOrganizationStructure(permissions: DirectoryPermissions): OrganizationStructureState {
  const api = useAPIClient();
  const service = useMemo(() => new OrganizationStructureService(api), [api]);
  const directory = useOrganizationDirectory(service, permissions);
  const { departments, refreshAll } = directory;
  const [pendingMutations, setPendingMutations] = useState(0);

  const refreshAfterMutation = useCallback(
    async <T>(operation: () => Promise<T>): Promise<T> => {
      setPendingMutations((pending) => pending + 1);
      try {
        return await operation();
      } finally {
        // A department may have been created even if the manager assignment failed.
        try {
          await refreshAll();
        } finally {
          setPendingMutations((pending) => pending - 1);
        }
      }
    },
    [refreshAll],
  );

  const createDepartment = useCallback(
    (input: DepartmentMutationInput) => refreshAfterMutation(() => service.createDepartment(input)),
    [refreshAfterMutation, service],
  );

  const createEmployee = useCallback(
    (input: CreateEmployeeInput) =>
      refreshAfterMutation(async () => {
        const result = await service.createEmployee(input, window.location.origin);
        return result.passwordSetupEmailQueued;
      }),
    [refreshAfterMutation, service],
  );

  const updateDepartment = useCallback(
    (departmentId: Identifier, title: string, managerId?: Identifier | null) => {
      const department = departments.find((item) => item.id === departmentId);
      const unchanged = managerId ? isDepartmentManager(department, managerId) : !department?.owners.length;
      return refreshAfterMutation(() =>
        service.updateDepartment(departmentId, title, unchanged ? undefined : managerId),
      );
    },
    [departments, refreshAfterMutation, service],
  );

  const moveDepartment = useCallback(
    (departmentId: Identifier, parentId: Identifier | null) =>
      refreshAfterMutation(() => service.moveDepartment(departmentId, parentId)),
    [refreshAfterMutation, service],
  );

  const deleteDepartment = useCallback(
    (departmentId: Identifier) => refreshAfterMutation(() => service.deleteDepartment(departmentId)),
    [refreshAfterMutation, service],
  );

  const assignEmployee = useCallback(
    (employeeId: Identifier, departmentId: Identifier, move: boolean) =>
      refreshAfterMutation(() =>
        move ? service.moveEmployee(employeeId, departmentId) : service.assignEmployee(employeeId, departmentId),
      ),
    [refreshAfterMutation, service],
  );

  const removeEmployee = useCallback(
    (employeeId: Identifier, departmentId: Identifier) =>
      refreshAfterMutation(() => service.removeEmployee(employeeId, departmentId)),
    [refreshAfterMutation, service],
  );

  const terminateEmployee = useCallback(
    (employeeId: Identifier, transfers?: ChatOwnershipTransfer[]) =>
      refreshAfterMutation(() => service.terminateEmployee(employeeId, transfers)),
    [refreshAfterMutation, service],
  );

  const addEmployees = useCallback(
    (departmentId: Identifier, employeeIds: Identifier[]) =>
      refreshAfterMutation(() => service.addEmployees(departmentId, employeeIds)),
    [refreshAfterMutation, service],
  );

  const assignManager = useCallback(
    async (departmentId: Identifier, employeeId: Identifier | null) => {
      const department = departments.find((item) => item.id === departmentId);
      if (employeeId && isDepartmentManager(department, employeeId)) return;
      await refreshAfterMutation(() =>
        employeeId ? service.assignManager(departmentId, employeeId) : service.removeManagers(departmentId),
      );
    },
    [departments, refreshAfterMutation, service],
  );

  return {
    ...directory,
    service,
    mutationLoading: pendingMutations > 0,
    createEmployee,
    createDepartment,
    updateDepartment,
    moveDepartment,
    deleteDepartment,
    assignEmployee,
    removeEmployee,
    terminateEmployee,
    addEmployees,
    assignManager,
  };
}
