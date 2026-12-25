/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Form, type FormInstance } from 'antd';
import { RUN_EMPLOYEE_ROLE_TITLES } from '../../../shared/logistics';

export function employeeRoleFilter(role: keyof typeof RUN_EMPLOYEE_ROLE_TITLES) {
  return { 'roles.title': { $in: [...RUN_EMPLOYEE_ROLE_TITLES[role]] } };
}

function employeeId(value: unknown) {
  if (value && typeof value === 'object') {
    const employee = value as { id?: unknown; value?: unknown };
    value = employee.id ?? employee.value;
  }
  return value == null ? '' : String(value);
}

export function useEmployeeOptions<T>(form: FormInstance, oppositeField: string, options: T[]) {
  const watched: unknown = Form.useWatch(oppositeField, { form, preserve: true });
  const selected: unknown = watched ?? form.getFieldValue(oppositeField);
  const excluded = new Set((Array.isArray(selected) ? selected : [selected]).map(employeeId).filter(Boolean));
  return excluded.size ? options.filter((option) => !excluded.has(employeeId(option))) : options;
}
