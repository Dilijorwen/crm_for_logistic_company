/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  allowsVedOperation,
  allowsFolderOperation,
  allowsSectionOperation,
} from '../../../../contracts/documentPermissions';
import {
  defaultDocumentSectionRights,
  documentRights,
  type AllFilesPolicy,
  type DocumentAccessRule,
  type DocumentRight,
  type DocumentRights,
  type FolderAccess,
  type FolderAccessConstraint,
} from '../../../../contracts/processDocuments';

export const editableDocumentRights = documentRights;
export const captions = {
  read: 'Просмотр',
  write: 'Загрузка',
  download: 'Скачивание',
  rename: 'Переименование',
  delete: 'Удаление',
} as const;
export type Recipient = { kind: DocumentAccessRule['kind']; subject: string; title: string; roles: string[] };
export type PermissionValues = {
  rules: DocumentAccessRule[];
  inherited?: DocumentAccessRule[];
  allFiles?: AllFilesPolicy;
  constraints?: FolderAccessConstraint[];
  defaultAllow?: boolean | DocumentRights;
  processNumber?: number;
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

function parentRestriction(values: PermissionValues, subject: ReturnType<typeof actor>, right: DocumentRight) {
  if (values.processNumber && right !== 'read') {
    const inherited = values.inherited ?? [];
    const granted = (operation: DocumentRight) =>
      allowsSectionOperation(inherited, [], operation, subject, defaultDocumentSectionRights('ved'), values.allFiles);
    if (granted('read') && !granted(right))
      return { type: 'folder' as const, title: 'ВЭД', grants: { rules: inherited } };
  }
  if (values.allFiles) {
    const { common, local } = values.allFiles;
    if (!allowsSectionOperation(common, local, right, subject)) {
      const companyOnly = allowsSectionOperation(common, [], right, subject);
      return {
        type: 'folder' as const,
        title: companyOnly ? 'Все файлы компании' : 'Все файлы всех компаний',
        grants: { rules: companyOnly ? local : common },
      };
    }
  }
  function denied(constraint: FolderAccessConstraint, operation: DocumentRight) {
    if (constraint.type === 'folder') return !allowsFolderOperation(constraint.grants, operation, subject);
    const allowed = ({ inherited, rules, allFiles, ved }: (typeof constraint.policies)[number]) =>
      ved
        ? allowsVedOperation(
            { common: inherited, local: rules, allFiles },
            ved.links,
            new Map(ved.rules.map((item) => [item.target, item.rules])),
            operation,
            subject,
          )
        : allowsSectionOperation(
            inherited,
            rules,
            operation,
            subject,
            defaultDocumentSectionRights(constraint.section),
            allFiles,
          );
    return operation === 'read'
      ? !(constraint.readPolicies ?? constraint.policies).some(allowed)
      : !constraint.policies.every(allowed);
  }
  return values.constraints?.find((constraint) => denied(constraint, 'read') || denied(constraint, right));
}

function permission(values: PermissionValues, recipient: Recipient, right: DocumentRight) {
  const subject = actor(recipient);
  if (subject.isRoot) return { checked: true, editable: false };
  // The same role must pass every parent and the current rule. Personal overrides apply to each role.
  const candidates =
    subject.roles.length > 1 ? subject.roles.map((role) => ({ ...subject, roles: [role] })) : [subject];
  let blocked: FolderAccessConstraint | undefined;
  let editable = false;
  for (const candidate of candidates) {
    const parent = parentRestriction(values, candidate, right);
    if (parent) {
      blocked = parent;
      continue;
    }
    const allowed = (operation: DocumentRight) => {
      const common = values.inherited ?? [];
      if (values.processNumber) {
        const processNumber = values.processNumber;
        return allowsVedOperation(
          { common, local: [], allFiles: values.allFiles },
          [{ processNumber, runId: null, shipmentId: null }],
          new Map([[`process:${processNumber}` as const, values.rules]]),
          operation,
          candidate,
        );
      }
      return allowsSectionOperation(common, values.rules, operation, candidate, values.defaultAllow, values.allFiles);
    };
    if (allowed(right)) return { checked: true, editable: true };
    if (right === 'read' || allowed('read')) editable = true;
  }
  return { checked: false, editable, blocked: editable ? undefined : blocked };
}

export function restriction(values: PermissionValues, recipient: Recipient, right: DocumentRight) {
  return permission(values, recipient, right).blocked;
}

export function isEditable(values: PermissionValues, recipient: Recipient, right: DocumentRight) {
  return permission(values, recipient, right).editable;
}

export function isChecked(values: PermissionValues, recipient: Recipient, right: DocumentRight) {
  return permission(values, recipient, right).checked;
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
    // Compare just this operation, keeping the recipient's own read setting in the baseline.
    delete rights[right];
    const fallback = kind === 'role' ? [] : roleRules;
    const baseline = isChecked({ ...values, rules: [...fallback, { kind, subject, rights }] }, recipient, right);
    const transfer = right === 'write' || right === 'download';
    const explicitView = rights.read === true && typeof values.defaultAllow === 'object';
    if (allow !== baseline || (transfer && explicitView)) rights[right] = allow;
    // Existing read grants historically include both transfers. A newly issued view-only
    // grant must not implicitly enable either of them. Inherited folder access stays inherited.
    if (right === 'read' && allow && !baseline && values.defaultAllow !== true && values.defaultAllow !== undefined) {
      rights.write ??= false;
      rights.download ??= false;
    }
    if (Object.keys(rights).length) rules.set(key, { kind, subject, rights });
    else rules.delete(key);
  }
  return [...rules.values()];
}
