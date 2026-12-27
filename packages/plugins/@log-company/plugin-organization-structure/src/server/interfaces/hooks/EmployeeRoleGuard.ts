/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import type { Database, Transaction } from '@nocobase/database';
import { EMPLOYEE_ROLES_HEADER } from '../../../shared/employeeRoles';

interface UpdateOptions {
  context?: Context;
  transaction?: Transaction;
  values?: Record<string, unknown>;
  associationContext?: unknown;
  sanitized?: boolean;
}

function parseExpectedRoles(header: string): Set<string> | null {
  try {
    const names: unknown = JSON.parse(decodeURIComponent(header));
    if (!Array.isArray(names) || !names.every((name) => typeof name === 'string' && name.length > 0)) return null;
    const roles = new Set<string>(names);
    return roles.size === names.length ? roles : null;
  } catch {
    return null;
  }
}

export function registerEmployeeRoleGuard(
  db: Database,
  readRoles: (id: string, transaction: Transaction) => Promise<string[] | null>,
) {
  db.on('users.beforeUpdate', async (user: { get(field: string): unknown }, options: UpdateOptions) => {
    const { transaction, context, values } = options;
    if (!context?.get || !options.sanitized || options.associationContext || !values || !('roles' in values)) return;

    const header = context.get(EMPLOYEE_ROLES_HEADER);
    if (!header && context.headers?.[EMPLOYEE_ROLES_HEADER.toLowerCase()] === undefined) return;
    const expected = parseExpectedRoles(header);
    if (!expected) return context.throw(400, 'Не удалось прочитать исходный список ролей.');
    if (!transaction) throw new Error('Для изменения ролей необходима транзакция.');
    const current = await readRoles(String(user.get('id')), transaction);
    if (!current || current.length !== expected.size || current.some((name) => !expected.has(name))) {
      context.throw(409, 'Роли сотрудника уже изменились. Обновите список ролей и повторите выбор.');
    }
  });
}
