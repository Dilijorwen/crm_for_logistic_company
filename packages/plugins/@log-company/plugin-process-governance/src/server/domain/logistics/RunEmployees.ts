/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LogisticsError } from './LogisticsError';

export type EmployeeRole = 'manager' | 'declarant';

export function assertDistinctEmployees(role: EmployeeRole, duplicate: boolean) {
  if (!duplicate) return;
  const title = role === 'manager' ? 'менеджером' : 'декларантом';
  throw new LogisticsError(
    'DUPLICATE_RUN_EMPLOYEE',
    `Один сотрудник не может быть основным и дополнительным ${title} одного ТС.`,
  );
}
