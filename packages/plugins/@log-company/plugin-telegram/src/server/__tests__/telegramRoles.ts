/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';

export function defineRoles(db: Database, departments = false) {
  db.collection({ name: 'roles', autoGenId: false, fields: [{ name: 'name', type: 'string', primaryKey: true }] });
  db.collection({
    name: 'rolesUsers',
    fields: [
      { name: 'roleName', type: 'string' },
      { name: 'userId', type: 'bigInt' },
    ],
  });
  if (!departments) return;
  db.collection({ name: 'departments' });
  db.collection({
    name: 'departmentsUsers',
    fields: [
      { name: 'departmentId', type: 'bigInt' },
      { name: 'userId', type: 'bigInt' },
    ],
  });
  db.collection({
    name: 'departmentsRoles',
    fields: [
      { name: 'departmentId', type: 'bigInt' },
      { name: 'roleName', type: 'string' },
    ],
  });
}
