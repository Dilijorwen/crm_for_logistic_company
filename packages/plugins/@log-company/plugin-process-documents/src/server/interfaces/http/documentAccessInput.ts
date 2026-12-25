/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  documentRecordId,
  documentRights,
  documentSections,
  isVedRuleTarget,
  type DocumentAccessChange,
  type DocumentAccessRule,
  type FolderAccess,
} from '../../../contracts/processDocuments';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { asRecord, ownerId } from './documentInput';

export function parseAccessChange(value: unknown): DocumentAccessChange {
  const item = asRecord(value);
  if (item.kind === 'ved') {
    if (!isVedRuleTarget(item.target) || item.companyId != null)
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку ВЭД.');
    return {
      kind: 'ved',
      target: item.target,
      rules: parseSectionRules(item.rules),
      expectedRules: parseSectionRules(item.expectedRules),
    };
  }
  if (item.kind === 'section') {
    const section = documentSections.find((section) => section === item.section);
    const companyId = documentRecordId(item.companyId);
    if (!section || (item.companyId != null && !companyId))
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите раздел и компанию.');
    return {
      kind: 'section',
      section,
      companyId,
      rules: parseSectionRules(item.rules),
      expectedRules: parseSectionRules(item.expectedRules),
    };
  }
  const folderId = documentRecordId(item.folderId);
  if (item.kind === 'folder') {
    if (!folderId) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку.');
    return {
      kind: 'folder',
      folderId,
      grants: parseGrants(item.grants),
      expectedGrants: parseGrants(item.expectedGrants),
    };
  }
  if (
    item.kind !== 'pattern' ||
    (item.folderId !== undefined && !folderId) ||
    typeof item.key !== 'string' ||
    !item.key.length ||
    item.key.length > 200000
  ) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите образец папки.');
  }
  return {
    kind: 'pattern',
    folderId,
    key: item.key,
    rules: parseSectionRules(item.rules),
    expectedRules: parseSectionRules(item.expectedRules),
  };
}

export function sectionTarget(values: Record<string, unknown>) {
  const section = documentSections.find((item) => item === values.section);
  if (!section) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите раздел документов.');
  return { section, companyId: ownerId(values.companyId) };
}

function validSubject(kind: 'role' | 'user', subject: unknown): subject is string {
  return (
    typeof subject === 'string' && (kind === 'role' ? /^[a-zA-Z0-9_.-]{1,128}$/ : /^[1-9][0-9]{0,18}$/).test(subject)
  );
}

export function parseSectionRules(value: unknown): DocumentAccessRule[] {
  if (!Array.isArray(value) || value.length > 1000) {
    throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверный список разрешений.');
  }
  const subjects = new Set<string>();
  return value.map((item) => {
    const { kind, subject, rights } = asRecord(item);
    const entries = Object.entries(asRecord(rights));
    if (
      (kind !== 'role' && kind !== 'user') ||
      !validSubject(kind, subject) ||
      subjects.has(`${kind}:${subject}`) ||
      !entries.length ||
      entries.some(
        ([key, permission]) => !documentRights.some((right) => right === key) || typeof permission !== 'boolean',
      )
    )
      throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверная роль, пользователь или право.');
    subjects.add(`${kind}:${subject}`);
    return { kind, subject, rights: Object.fromEntries(entries) };
  });
}

export function parseGrants(value: unknown): FolderAccess | null {
  if (value === null) return null;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { rules, defaultAllow } = asRecord(value);
    return { rules: parseSectionRules(rules), ...(defaultAllow === false && { defaultAllow }) };
  }
  if (!Array.isArray(value) || value.length > 100) {
    throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверный список разрешений.');
  }
  return value.map((item) => {
    const { kind, subject, level } = asRecord(item);
    if (
      (kind !== 'role' && kind !== 'user') ||
      !validSubject(kind, subject) ||
      (level !== 'read' && level !== 'write' && level !== 'delete')
    ) {
      throw new ProcessDocumentsError('INVALID_FOLDER_ACCESS', 'Неверная роль, пользователь или уровень доступа.');
    }
    return { kind, subject, level };
  });
}
