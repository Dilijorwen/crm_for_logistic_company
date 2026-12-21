/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useOrganizationTranslation } from '../../../shared/lib';
import { apiErrorMessage } from '../api/apiResponse';
import type { OrganizationStructureService } from '../api/organizationStructureService';
import type { EmployeeFilter, OrganizationDepartment, OrganizationEmployee, OrganizationPermissions } from './types';

const EMPLOYEE_PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 300;

export type DirectoryPermissions = Pick<OrganizationPermissions, 'canViewDepartments' | 'canViewUsers'>;

export function useOrganizationDirectory(
  service: OrganizationStructureService,
  { canViewDepartments, canViewUsers }: DirectoryPermissions,
) {
  const { t } = useOrganizationTranslation();
  const canViewEmployees = canViewDepartments && canViewUsers;
  const [departments, setDepartments] = useState<OrganizationDepartment[]>([]);
  const [employees, setEmployees] = useState<OrganizationEmployee[]>([]);
  const [structureLoading, setStructureLoading] = useState(canViewDepartments);
  const [employeesLoading, setEmployeesLoading] = useState(canViewEmployees);
  const [structureError, setStructureError] = useState<string | null>(null);
  const [employeesError, setEmployeesError] = useState<string | null>(null);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employeeFilter, setEmployeeFilter] = useState<EmployeeFilter>('all');
  const [nextPage, setNextPage] = useState<number | null>(null);
  const structureRequest = useRef(0);
  const employeeRequest = useRef(0);

  const loadStructure = useCallback(async () => {
    if (!canViewDepartments) return;
    const request = ++structureRequest.current;
    setStructureLoading(true);
    setStructureError(null);
    try {
      const result = await service.getStructure();
      if (request === structureRequest.current) setDepartments(result);
    } catch (error) {
      if (request === structureRequest.current) setStructureError(apiErrorMessage(error, t('errors.loadStructure')));
    } finally {
      if (request === structureRequest.current) setStructureLoading(false);
    }
  }, [canViewDepartments, service, t]);

  const loadEmployees = useCallback(
    async (page: number) => {
      if (!canViewEmployees) return;
      const request = ++employeeRequest.current;
      setEmployeesLoading(true);
      setEmployeesError(null);
      try {
        const result = await service.getEmployees({
          search: employeeSearch,
          filter: employeeFilter,
          page,
          pageSize: EMPLOYEE_PAGE_SIZE,
        });
        if (request !== employeeRequest.current) return;
        setEmployees((current) => (page > 1 ? [...current, ...result.items] : result.items));
        setNextPage(result.page < result.totalPages ? result.page + 1 : null);
      } catch (error) {
        if (request === employeeRequest.current) setEmployeesError(apiErrorMessage(error, t('errors.loadEmployees')));
      } finally {
        if (request === employeeRequest.current) setEmployeesLoading(false);
      }
    },
    [canViewEmployees, employeeFilter, employeeSearch, service, t],
  );

  useEffect(() => {
    if (!canViewDepartments) {
      setDepartments([]);
      setStructureLoading(false);
      setStructureError(null);
      return;
    }
    loadStructure();
    return () => {
      structureRequest.current += 1;
    };
  }, [canViewDepartments, loadStructure]);

  useEffect(() => {
    setNextPage(null);
    setEmployeesLoading(canViewEmployees);
    setEmployeesError(null);
    if (!canViewEmployees) {
      setEmployees([]);
      return;
    }
    const request = employeeRequest.current;
    const timer = window.setTimeout(() => {
      if (employeeRequest.current === request) loadEmployees(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      employeeRequest.current += 1;
      window.clearTimeout(timer);
    };
  }, [canViewEmployees, loadEmployees]);

  // A mutation can finish after the search, role or page has changed.
  const currentRefresh = useRef<(() => Promise<void>) | null>(null);
  useLayoutEffect(() => {
    currentRefresh.current = async () => {
      await Promise.all([loadStructure(), loadEmployees(1)]);
    };
    return () => {
      currentRefresh.current = null;
    };
  }, [loadEmployees, loadStructure]);

  const refreshAll = useCallback(async () => {
    await currentRefresh.current?.();
  }, []);
  const loadMoreEmployees = useCallback(async () => {
    if (!employeesLoading && nextPage) await loadEmployees(nextPage);
  }, [employeesLoading, loadEmployees, nextPage]);

  return {
    departments: canViewDepartments ? departments : [],
    employees: canViewEmployees ? employees : [],
    structureLoading,
    employeesLoading,
    structureError,
    employeesError,
    employeeSearch,
    employeeFilter,
    hasMoreEmployees: canViewEmployees && nextPage !== null,
    setEmployeeSearch,
    setEmployeeFilter,
    loadMoreEmployees,
    refreshAll,
  };
}
