/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LogisticsError } from './LogisticsError';
import { RUN_EMPLOYEE_ROLE_TITLES } from '../../../shared/logistics';

export type EmployeeRole = keyof typeof RUN_EMPLOYEE_ROLE_TITLES;

export function assertEmployeeRole(role: EmployeeRole, assignedTitles: readonly string[]) {
  if (RUN_EMPLOYEE_ROLE_TITLES[role].some((title) => assignedTitles.includes(title))) return;
  throw new LogisticsError(
    'INVALID_RUN_EMPLOYEE_ROLE',
    role === 'manager'
      ? 'Менеджером ТС можно назначить только сотрудника с ролью «Менеджер» или «Декларант».'
      : 'Декларантом ТС можно назначить только сотрудника с ролью «Декларант».',
  );
}

export function assertDistinctEmployees(role: EmployeeRole, duplicate: boolean) {
  if (!duplicate) return;
  const title = role === 'manager' ? 'менеджером' : 'декларантом';
  throw new LogisticsError(
    'DUPLICATE_RUN_EMPLOYEE',
    `Один сотрудник не может быть основным и дополнительным ${title} одного ТС.`,
  );
}
