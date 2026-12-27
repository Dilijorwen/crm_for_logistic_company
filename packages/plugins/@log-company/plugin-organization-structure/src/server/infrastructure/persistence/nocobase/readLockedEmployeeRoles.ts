/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Model, Transaction } from '@nocobase/database';

export async function readLockedEmployeeRoles(db: Database, employeeId: string, transaction: Transaction) {
  // Lock the owner even when the join table has no rows. Read the assignments after obtaining the lock.
  const employee = await db.getModel('users').findByPk(employeeId, {
    attributes: ['id'],
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  if (!employee) return null;
  // A role can also be revoked through roles.users, without an update of the user itself.
  const roles: Model[] = await db.getModel('rolesUsers').findAll({
    attributes: ['roleName'],
    where: { userId: employeeId },
    order: [['roleName', 'ASC']],
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  return roles.map((role) => String(role.get('roleName')));
}
