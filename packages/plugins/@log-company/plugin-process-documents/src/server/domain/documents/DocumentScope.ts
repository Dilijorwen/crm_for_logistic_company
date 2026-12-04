/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ProcessDocumentsError } from './DocumentErrors';
import type { CompanyDocumentArea } from '../../../contracts/processDocuments';
import {
  companyRequestFolderTypes,
  isCompanyRequestFolder,
  shipmentDepartmentFolders,
} from '../../../contracts/processDocuments';

export type CompanyDocumentScope = { mode: 'company'; companyId: string; companyArea?: CompanyDocumentArea };
export type DocumentScope =
  | { mode: 'cargo'; cargoOrderId: string }
  | { mode: 'shipment'; shipmentId: string }
  | { mode: 'draft'; draftToken: string }
  | { mode: 'run'; runId: string }
  | CompanyDocumentScope;

export function documentScopeLockKey(scope: DocumentScope): string {
  switch (scope.mode) {
    case 'cargo':
      return `cargo:${scope.cargoOrderId}`;
    case 'company':
      return `company:${scope.companyId}`;
    case 'shipment':
      return `shipment:${scope.shipmentId}`;
    case 'run':
      return `run:${scope.runId}`;
    case 'draft':
      return `draft:${scope.draftToken}`;
  }
}

export interface CompanyDocumentTarget {
  cargoOrderId?: string | null;
  companyId?: string | null;
  companyArea?: CompanyDocumentArea;
  runId?: string | null;
}

export interface ScopedRecord extends CompanyDocumentTarget {
  shipmentId: string | null;
  draftToken: string | null;
}

export function isShipmentDepartmentFolder(folder: {
  shipmentId: string | null;
  parentFolderId: string | null;
  title: string;
}): boolean {
  return (
    folder.shipmentId !== null &&
    folder.parentFolderId === null &&
    shipmentDepartmentFolders.some((title) => title === folder.title)
  );
}

export function isManagedCompanyFolder(scope: DocumentScope, path: readonly string[]): boolean {
  return (
    scope.mode === 'company' &&
    scope.companyArea === 'company' &&
    isCompanyRequestFolder(path[0] ?? '') &&
    (path.length === 1 || (path.length === 2 && path[1] === companyRequestFolderTypes.our_companies))
  );
}

export function assertShipmentFolderIsNotProtected(folder: Parameters<typeof isShipmentDepartmentFolder>[0]) {
  if (isShipmentDepartmentFolder(folder)) {
    throw new ProcessDocumentsError(
      'DOCUMENT_ACCESS_DENIED',
      'Стандартную папку отдела нельзя удалить или переименовать.',
    );
  }
}

export function parseIdentifier(value: unknown): string | null {
  if (value == null || value === '') {
    return null;
  }
  if (typeof value === 'object') {
    const objectValue = value as Record<string, unknown>;
    return parseIdentifier(objectValue.id ?? objectValue.value ?? objectValue.filterByTk);
  }
  return String(value);
}

export function parseDraftToken(value: unknown): string | null {
  const token = parseIdentifier(value)?.trim();
  if (!token || !/^[a-zA-Z0-9_-]{16,120}$/.test(token)) {
    return null;
  }
  return token;
}

export function normalizeNullableIdentifier(value: unknown): string | null {
  return parseIdentifier(value);
}

export function recordMatchesScope(record: ScopedRecord, scope: DocumentScope): boolean {
  if (scope.mode === 'cargo') return record.cargoOrderId === scope.cargoOrderId;
  if (record.cargoOrderId) return false;
  if (scope.mode === 'shipment') {
    return record.shipmentId === scope.shipmentId;
  }
  if (scope.mode === 'run') return record.runId === scope.runId;
  if (scope.mode === 'company') {
    return !record.runId && record.companyId === scope.companyId && record.companyArea === scope.companyArea;
  }
  return !record.companyId && record.shipmentId === null && record.draftToken === scope.draftToken;
}

export function assertRecordMatchesScope(record: ScopedRecord, scope: DocumentScope): void {
  if (!recordMatchesScope(record, scope)) {
    throw new ProcessDocumentsError('CROSS_SCOPE_FOLDER', 'Нельзя использовать папку из другого раздела документов.');
  }
}

export function assertDraftOwner(
  record: ScopedRecord & { createdById: string | null },
  scope: DocumentScope,
  actor: { userId: string | null; isRoot: boolean },
): void {
  if (scope.mode !== 'draft' || record.draftToken !== scope.draftToken) {
    throw new ProcessDocumentsError('DRAFT_ACCESS_DENIED', 'Нет прав для действия с черновыми документами поставки.');
  }
  if (actor.isRoot || (actor.userId !== null && record.createdById === actor.userId)) {
    return;
  }
  throw new ProcessDocumentsError('DRAFT_ACCESS_DENIED', 'Нет прав для действия с черновыми документами поставки.');
}
