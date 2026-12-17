/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useACLRoleContext, useAclSnippets } from '@nocobase/client';
import { useCallback } from 'react';
import type { Identifier, OrganizationPermissions } from './types';

const DEPARTMENTS_ACL_SNIPPET = 'pm.departments';
const USERS_ACL_SNIPPET = 'pm.users';
const ROLES_ACL_SNIPPET = 'pm.acl.roles';

function allowsField(actionParameters: unknown, field: string, readingRoles: boolean): boolean {
  if (actionParameters === null || typeof actionParameters !== 'object' || Array.isArray(actionParameters)) {
    return actionParameters === true;
  }
  const { fields, appends, except, whitelist, blacklist } = actionParameters as Record<string, unknown>;
  if (Array.isArray(blacklist) && blacklist.includes(field)) return false;
  if (Array.isArray(whitelist) && !whitelist.includes(field)) return false;
  if (readingRoles) {
    // Для сохранения полного состава ролей необходимы их имена, даже если заголовки скрыты.
    const includesName = (paths: unknown) =>
      Array.isArray(paths) && (paths.includes('roles') || paths.includes('roles.name'));
    if (includesName(except)) return false;
    if (Array.isArray(fields) || Array.isArray(appends)) return includesName(fields) || includesName(appends);
  }
  return !Array.isArray(fields) || fields.includes(field);
}

export function useOrganizationPermissions(): OrganizationPermissions {
  const { allowAll, parseAction } = useACLRoleContext();
  const { allow: hasAclSnippet } = useAclSnippets();
  const hasDepartmentsSettingsAccess = hasAclSnippet(DEPARTMENTS_ACL_SNIPPET);
  const hasUsersSettingsAccess = hasAclSnippet(USERS_ACL_SNIPPET);
  const hasRolesSettingsAccess = hasAclSnippet(ROLES_ACL_SNIPPET);
  const hasAction = useCallback(
    (actionPath: string, recordId?: Identifier): boolean =>
      Boolean(allowAll || parseAction(actionPath, { ignoreScope: !recordId, recordPkValue: recordId })),
    [allowAll, parseAction],
  );
  const hasFieldAction = useCallback(
    (actionPath: string, fieldName: string, recordId?: Identifier): boolean => {
      if (allowAll) {
        return true;
      }
      const actionParameters = parseAction(actionPath, { ignoreScope: !recordId, recordPkValue: recordId });
      if (!actionParameters) {
        return false;
      }
      // При проверке строки NocoBase может вернуть {} из allowedActions без полевых ограничений.
      const fieldPermissions =
        recordId && !Object.keys(actionParameters).length
          ? parseAction(actionPath, { ignoreScope: true, recordPkValue: recordId })
          : actionParameters;
      return allowsField(fieldPermissions, fieldName, actionPath === 'users:get' && fieldName === 'roles');
    },
    [allowAll, parseAction],
  );

  return {
    canViewDepartments: hasDepartmentsSettingsAccess || hasAction('departments:list'),
    canViewUsers: hasDepartmentsSettingsAccess || hasUsersSettingsAccess || hasAction('users:list'),
    canCreateEmployee:
      hasUsersSettingsAccess ||
      (hasFieldAction('users:create', 'nickname') &&
        hasFieldAction('users:create', 'email') &&
        hasFieldAction('users:create', 'username') &&
        hasFieldAction('users:create', 'password')),
    canCreateDepartment: (parentId) =>
      hasDepartmentsSettingsAccess ||
      (hasFieldAction('departments:create', 'title') &&
        (parentId === null || hasFieldAction('departments:create', 'parent'))),
    canUpdateDepartment: (departmentId) =>
      hasDepartmentsSettingsAccess || hasFieldAction('departments:update', 'title', departmentId),
    canMoveDepartment: (departmentId) =>
      hasDepartmentsSettingsAccess || hasFieldAction('departments:update', 'parent', departmentId),
    canDeleteDepartment: (departmentId) =>
      hasDepartmentsSettingsAccess || hasAction('departments:destroy', departmentId),
    canAssignEmployee: (employeeId) =>
      hasDepartmentsSettingsAccess || hasFieldAction('users:update', 'departments', employeeId),
    canMoveEmployee: (employeeId) =>
      hasDepartmentsSettingsAccess || hasFieldAction('users:update', 'departments', employeeId),
    canRemoveEmployee: (employeeId) =>
      hasDepartmentsSettingsAccess || hasFieldAction('users:update', 'departments', employeeId),
    canTerminateEmployee: (employeeId) =>
      employeeId !== '1' && (hasUsersSettingsAccess || hasAction('users:destroy', employeeId)),
    canEditEmployeeRoles: (employeeId) =>
      (hasDepartmentsSettingsAccess || hasRolesSettingsAccess || hasAction('roles:list')) &&
      (hasUsersSettingsAccess ||
        (hasFieldAction('users:get', 'roles', employeeId) && hasFieldAction('users:update', 'roles', employeeId))),
    canAddMembers: (departmentId) =>
      hasDepartmentsSettingsAccess || hasFieldAction('departments:update', 'members', departmentId),
    canAssignManager: (departmentId) =>
      hasDepartmentsSettingsAccess ||
      (hasFieldAction('departments:update', 'members', departmentId) &&
        hasFieldAction('departments:update', 'owners', departmentId)),
  };
}
