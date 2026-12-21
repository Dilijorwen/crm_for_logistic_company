/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useRef, useState } from 'react';
import type { Identifier, OrganizationDepartment, OrganizationEmployee } from './types';

interface DepartmentFormState {
  department?: OrganizationDepartment;
  initialParentId: Identifier | null;
}

function useDialog<T>() {
  const [dialog, setDialog] = useState<{ target: T } | null>(null);
  const active = useRef<typeof dialog>(null);

  function open(target: T) {
    active.current = { target };
    setDialog(active.current);
  }

  function close() {
    // Ответ на предыдущую отправку не должен закрыть вновь открытую форму той же записи.
    if (!dialog || active.current !== dialog) return false;
    active.current = null;
    setDialog(null);
    return true;
  }

  return { target: dialog?.target ?? null, isOpen: Boolean(dialog), open, close };
}

export function useOrganizationDialogs() {
  return {
    departmentForm: useDialog<DepartmentFormState>(),
    moveDepartment: useDialog<OrganizationDepartment>(),
    assignEmployee: useDialog<OrganizationEmployee>(),
    createEmployee: useDialog<void>(),
    addEmployees: useDialog<OrganizationDepartment>(),
    manager: useDialog<OrganizationDepartment>(),
    members: useDialog<Identifier>(),
    userDetails: useDialog<OrganizationEmployee>(),
    editRoles: useDialog<OrganizationEmployee>(),
    terminate: useDialog<OrganizationEmployee>(),
  };
}
