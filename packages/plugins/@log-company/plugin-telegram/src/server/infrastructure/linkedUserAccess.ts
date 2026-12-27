/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';

// The Telegram workers have no HTTP session. Use the same direct and department grants as setCurrentRole.
export function linkedUserHasRole(db: Database, owner: string, lock = false): string {
  const users = db.getCollection('users');
  const roles = db.getCollection('roles');
  const assignments = db.getCollection('rolesUsers');
  if (!users || !roles || !assignments) return 'FALSE';
  const userId = users.getRealFieldName('id', true);
  const roleTable = roles.getRealTableName(true);
  const name = roles.getRealFieldName('name', true);
  // A reply must retain a valid assignment until its transaction commits.
  const share = lock ? 'FOR SHARE' : '';
  const direct = `EXISTS (
    SELECT 1 FROM ${assignments.getRealTableName(true)} a
    JOIN ${roleTable} assigned_role ON assigned_role.${name}=a.${assignments.getRealFieldName('roleName', true)}
    WHERE a.${assignments.getRealFieldName('userId', true)}=u.${userId} ${share}
  )`;
  const departments = db.getCollection('departments');
  const members = db.getCollection('departmentsUsers');
  const grants = db.getCollection('departmentsRoles');
  const inherited =
    departments && members && grants
      ? `EXISTS (
      SELECT 1 FROM ${members.getRealTableName(true)} membership
      JOIN ${departments.getRealTableName(true)} dept
        ON dept.id=membership.${members.getRealFieldName('departmentId', true)}
      JOIN ${grants.getRealTableName(true)} g ON g.${grants.getRealFieldName('departmentId', true)}=dept.id
      JOIN ${roleTable} assigned_role ON assigned_role.${name}=g.${grants.getRealFieldName('roleName', true)}
      WHERE membership.${members.getRealFieldName('userId', true)}=u.${userId} ${share}
    )`
      : 'FALSE';
  return `EXISTS (SELECT 1 FROM ${users.getRealTableName(true)} u
    WHERE u.${userId}=l.${owner} AND (${direct} OR ${inherited}) ${share})`;
}
