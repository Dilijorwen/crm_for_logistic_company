/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { allowsFolderOperation, allowsSectionOperation } from '../../../../contracts/documentPermissions';
import {
  defaultDocumentSectionRights,
  type DocumentAccessRule,
  type DocumentRight,
  type DocumentRights,
  type FolderAccess,
  type FolderAccessConstraint,
} from '../../../../contracts/processDocuments';

export const editableDocumentRights = ['read', 'rename', 'delete'] as const;
export type Recipient = { kind: DocumentAccessRule['kind']; subject: string; title: string; roles: string[] };
export type PermissionValues = {
  rules: DocumentAccessRule[];
  inherited?: DocumentAccessRule[];
  constraints?: FolderAccessConstraint[];
  defaultAllow?: boolean | DocumentRights;
};

export function folderAccessRules(access?: FolderAccess | null): DocumentAccessRule[] {
  if (!Array.isArray(access)) return access?.rules ?? [];
  const rules = new Map<string, DocumentAccessRule>();
  for (const { kind, subject, level } of access) {
    const key = kind + ':' + subject;
    const rights = { ...rules.get(key)?.rights, read: true };
    if (level !== 'read') {
      rights.write = true;
      rights.rename = true;
    }
    if (level === 'delete') rights.delete = true;
    rules.set(key, { kind, subject, rights });
  }
  return [...rules.values()];
}

export function folderAccessValue(
  access: FolderAccess | null | undefined,
  rules: DocumentAccessRule[],
): FolderAccess | null {
  const defaultAllow = Array.isArray(access) ? false : access?.defaultAllow;
  return rules.length || defaultAllow === false ? { rules, defaultAllow } : null;
}

function actor(recipient: Recipient) {
  return {
    roles: recipient.roles,
    userId: recipient.kind === 'user' ? recipient.subject : null,
    isRoot: recipient.roles.includes('root'),
  };
}

export function restriction(values: PermissionValues, recipient: Recipient, right: DocumentRight) {
  const subject = actor(recipient);
  function denied(constraint: FolderAccessConstraint, operation: DocumentRight) {
    if (constraint.type === 'folder') return !allowsFolderOperation(constraint.grants, operation, subject);
    const allowed = ({ inherited, rules }: (typeof constraint.policies)[number]) =>
      allowsSectionOperation(inherited, rules, operation, subject, defaultDocumentSectionRights(constraint.section));
    return operation === 'read'
      ? !(constraint.readPolicies ?? constraint.policies).some(allowed)
      : !constraint.policies.every(allowed);
  }
  return values.constraints?.find((constraint) => denied(constraint, 'read') || denied(constraint, right));
}

export function isEditable(values: PermissionValues, recipient: Recipient, right: DocumentRight) {
  return (
    !actor(recipient).isRoot &&
    !restriction(values, recipient, right) &&
    (right === 'read' ||
      allowsSectionOperation(values.inherited ?? [], values.rules, 'read', actor(recipient), values.defaultAllow))
  );
}

export function isChecked(values: PermissionValues, recipient: Recipient, right: DocumentRight) {
  return (
    !restriction(values, recipient, right) &&
    allowsSectionOperation(values.inherited ?? [], values.rules, right, actor(recipient), values.defaultAllow)
  );
}

export function togglePermission(
  values: PermissionValues,
  recipients: Recipient[],
  right: DocumentRight,
  allow: boolean,
) {
  const rules = new Map(values.rules.map((rule) => [rule.kind + ':' + rule.subject, rule]));
  const roleRules = values.rules.filter((rule) => rule.kind === 'role');
  for (const recipient of recipients) {
    if (!isEditable(values, recipient, right)) continue;
    const { kind, subject } = recipient;
    const key = kind + ':' + subject;
    const rights = { ...rules.get(key)?.rights };
    // Omitting the recipient's own setting restores its effective baseline, including role-specific exceptions.
    const fallback = kind === 'role' ? [] : roleRules;
    const set = (operation: DocumentRight, allowed: boolean) => {
      const inherited = allowsSectionOperation(
        values.inherited ?? [],
        fallback,
        operation,
        actor(recipient),
        values.defaultAllow,
      );
      if (allowed === inherited) delete rights[operation];
      else rights[operation] = allowed;
    };
    if (right === 'read') {
      set('read', allow);
      set('write', allow);
    } else {
      if (allow && isChecked(values, recipient, 'write')) {
        set('read', true);
        set('write', true);
      }
      set(right, allow);
    }
    if (Object.keys(rights).length) rules.set(key, { kind, subject, rights });
    else rules.delete(key);
  }
  return [...rules.values()];
}
