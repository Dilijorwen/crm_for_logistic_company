/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const aclMocks = vi.hoisted(() => ({
  allowAll: false,
  hasAclSnippet: vi.fn(),
  parseAction: vi.fn(),
}));

vi.mock('@nocobase/client', () => ({
  useACLRoleContext: () => ({
    allowAll: aclMocks.allowAll,
    parseAction: aclMocks.parseAction,
  }),
  useAclSnippets: () => ({
    allow: aclMocks.hasAclSnippet,
  }),
}));

import { useOrganizationPermissions } from '../useOrganizationPermissions';

describe('useOrganizationPermissions', () => {
  beforeEach(() => {
    aclMocks.allowAll = false;
    aclMocks.hasAclSnippet.mockReset().mockReturnValue(false);
    aclMocks.parseAction.mockReset().mockReturnValue(null);
  });

  it('enables organization management for a role with the standard departments settings permission', () => {
    aclMocks.hasAclSnippet.mockImplementation((snippet: string) => snippet === 'pm.departments');

    const { result } = renderHook(() => useOrganizationPermissions());
    const permissions = result.current;

    expect(permissions.canViewDepartments).toBe(true);
    expect(permissions.canViewUsers).toBe(true);
    expect(permissions.canCreateEmployee).toBe(false);
    expect(permissions.canCreateDepartment(null)).toBe(true);
    expect(permissions.canCreateDepartment('department-1')).toBe(true);
    expect(permissions.canUpdateDepartment('department-1')).toBe(true);
    expect(permissions.canMoveDepartment('department-1')).toBe(true);
    expect(permissions.canDeleteDepartment('department-1')).toBe(true);
    expect(permissions.canAssignEmployee('user-1')).toBe(true);
    expect(permissions.canMoveEmployee('user-1')).toBe(true);
    expect(permissions.canRemoveEmployee('user-1')).toBe(true);
    expect(permissions.canTerminateEmployee('user-1')).toBe(false);
    expect(permissions.canAddMembers('department-1')).toBe(true);
    expect(permissions.canAssignManager('department-1')).toBe(true);
  });

  it('uses the users settings permission for viewing and creating users', () => {
    aclMocks.hasAclSnippet.mockImplementation((snippet: string) => snippet === 'pm.users');

    const { result } = renderHook(() => useOrganizationPermissions());
    const permissions = result.current;

    expect(permissions.canViewUsers).toBe(true);
    expect(permissions.canCreateEmployee).toBe(true);
    expect(permissions.canViewDepartments).toBe(false);
    expect(permissions.canAssignEmployee('user-1')).toBe(false);
    expect(permissions.canTerminateEmployee('user-2')).toBe(true);
    expect(permissions.canTerminateEmployee('1')).toBe(false);
  });

  it('maps association mutations to update permissions on their source collections', () => {
    aclMocks.parseAction.mockImplementation((actionPath: string) => {
      const permissions: Record<string, Record<string, unknown>> = {
        'departments:list': {},
        'departments:create': { whitelist: ['title', 'parent'] },
        'departments:update': { whitelist: ['title', 'parent', 'members', 'owners'] },
        'departments:destroy': {},
        'users:list': {},
        'users:create': { whitelist: ['nickname', 'email', 'username', 'password'] },
        'users:update': { whitelist: ['departments'] },
        'users:destroy': {},
      };
      return permissions[actionPath] ?? null;
    });

    const { result } = renderHook(() => useOrganizationPermissions());
    const permissions = result.current;

    expect(permissions.canCreateDepartment('department-1')).toBe(true);
    expect(permissions.canCreateEmployee).toBe(true);
    expect(permissions.canUpdateDepartment('department-1')).toBe(true);
    expect(permissions.canMoveDepartment('department-1')).toBe(true);
    expect(permissions.canAssignEmployee('user-1')).toBe(true);
    expect(permissions.canTerminateEmployee('user-1')).toBe(true);
    expect(permissions.canAddMembers('department-1')).toBe(true);
    expect(permissions.canAssignManager('department-1')).toBe(true);
    expect(aclMocks.parseAction).not.toHaveBeenCalledWith(
      expect.stringMatching(/^(users\.departments|departments\.members):/),
      expect.anything(),
    );
  });

  it('respects field whitelists for department and membership mutations', () => {
    aclMocks.parseAction.mockImplementation((actionPath: string) => {
      const permissions: Record<string, Record<string, unknown>> = {
        'departments:create': { whitelist: ['title'] },
        'departments:update': { whitelist: ['title'] },
        'users:update': { whitelist: ['nickname'] },
        'users:create': { whitelist: ['nickname', 'email', 'username'] },
      };
      return permissions[actionPath] ?? null;
    });

    const { result } = renderHook(() => useOrganizationPermissions());
    const permissions = result.current;

    expect(permissions.canCreateDepartment(null)).toBe(true);
    expect(permissions.canCreateEmployee).toBe(false);
    expect(permissions.canCreateDepartment('department-1')).toBe(false);
    expect(permissions.canUpdateDepartment('department-1')).toBe(true);
    expect(permissions.canMoveDepartment('department-1')).toBe(false);
    expect(permissions.canAssignEmployee('user-1')).toBe(false);
    expect(permissions.canTerminateEmployee('user-1')).toBe(false);
    expect(permissions.canAddMembers('department-1')).toBe(false);
    expect(permissions.canAssignManager('department-1')).toBe(false);
  });

  it('allows every operation for the root role', () => {
    aclMocks.allowAll = true;

    const { result } = renderHook(() => useOrganizationPermissions());

    expect(result.current.canCreateDepartment('department-1')).toBe(true);
    expect(result.current.canCreateEmployee).toBe(true);
    expect(result.current.canMoveDepartment('department-1')).toBe(true);
    expect(result.current.canAssignEmployee('user-1')).toBe(true);
    expect(result.current.canTerminateEmployee('user-1')).toBe(true);
    expect(result.current.canTerminateEmployee('1')).toBe(false);
    expect(result.current.canEditEmployeeRoles('user-1')).toBe(true);
    expect(result.current.canAssignManager('department-1')).toBe(true);
  });

  it('requires access to the role catalog and a scoped roles field update', () => {
    aclMocks.parseAction.mockImplementation((actionPath: string, { recordPkValue }) => {
      if (actionPath === 'roles:list') return {};
      if (actionPath === 'users:get') return { whitelist: ['roles'] };
      if (actionPath === 'users:update' && recordPkValue === 'editable') return { whitelist: ['roles'] };
      if (actionPath === 'users:update' && recordPkValue === 'restricted-fields') return { whitelist: ['nickname'] };
      return null;
    });
    const { result } = renderHook(() => useOrganizationPermissions());

    expect(result.current.canEditEmployeeRoles('editable')).toBe(true);
    expect(result.current.canEditEmployeeRoles('outside-scope')).toBe(false);
    expect(result.current.canEditEmployeeRoles('restricted-fields')).toBe(false);
    expect(aclMocks.parseAction).toHaveBeenCalledWith('users:update', {
      ignoreScope: false,
      recordPkValue: 'editable',
    });
  });

  it.each([
    [{ fields: ['id'] }, false],
    [{ fields: ['id'], appends: ['roles'] }, true],
    [{ fields: ['roles.name'] }, true],
    [{ appends: ['roles.title'] }, false],
    [{ fields: [], appends: [] }, false],
    [{ except: ['roles'] }, false],
    [{ appends: ['roles'], except: ['roles.name'] }, false],
    [{ appends: ['roles'], except: ['roles.title'] }, true],
    [{ whitelist: ['nickname'] }, false],
  ])('проверяет чтение имён ролей независимо от допуска к строке при %j', (read, allowed) => {
    aclMocks.parseAction.mockImplementation((path: string, { ignoreScope }) => {
      if (path === 'roles:list') return {};
      if (path === 'users:get') return ignoreScope ? read : {};
      if (path === 'users:update') return { whitelist: ['roles'] };
      return null;
    });
    const { result } = renderHook(() => useOrganizationPermissions());
    expect(result.current.canEditEmployeeRoles('2')).toBe(allowed);
    expect(result.current.canRemoveEmployee('2')).toBe(false);
  });

  it('не заменяет проверку разрешённых полей записи допуском к строке', () => {
    aclMocks.parseAction.mockImplementation((path: string, { ignoreScope }) => {
      if (path === 'roles:list' || path === 'users:get') return {};
      if (path === 'users:update') return ignoreScope ? { whitelist: ['departments'] } : {};
      return null;
    });
    const { result } = renderHook(() => useOrganizationPermissions());
    expect(result.current.canEditEmployeeRoles('2')).toBe(false);
    expect(result.current.canRemoveEmployee('2')).toBe(true);
  });

  it('учитывает запрет изменения ролей и отделов при разрешённом обновлении пользователя', () => {
    aclMocks.parseAction.mockImplementation((path: string) => {
      if (path === 'roles:list' || path === 'users:get') return {};
      if (path === 'users:update') return { whitelist: ['roles', 'departments'], blacklist: ['roles', 'departments'] };
      return null;
    });
    const { result } = renderHook(() => useOrganizationPermissions());
    expect(result.current.canEditEmployeeRoles('2')).toBe(false);
    expect(result.current.canRemoveEmployee('2')).toBe(false);
  });

  it('allows the standard user management grant with access to the role catalog', () => {
    aclMocks.hasAclSnippet.mockImplementation((snippet: string) => ['pm.users', 'pm.departments'].includes(snippet));
    const { result } = renderHook(() => useOrganizationPermissions());

    expect(result.current.canEditEmployeeRoles('user-1')).toBe(true);
  });
});
