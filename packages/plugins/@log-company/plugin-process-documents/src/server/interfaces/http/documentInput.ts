/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import {
  documentRecordId,
  isCompanyDocumentArea,
  PROCESS_DOCUMENTS_DRAFT_FIELD,
} from '../../../contracts/processDocuments';
import { ProcessDocumentsError, type ProcessDocumentsErrorCode } from '../../domain/documents/DocumentErrors';
import { parseDraftToken, parseIdentifier } from '../../domain/documents/DocumentScope';

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function actionValues(context: Context): Record<string, unknown> {
  const request = asRecord(context.request);
  return {
    ...asRecord(request.body),
    ...asRecord(context.action?.params?.values),
    ...asRecord(context.action?.params),
    ...asRecord(context.query),
  };
}

export function catalogIdentifier(value: unknown): string {
  const id = documentRecordId(value);
  if (!id) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Некорректный идентификатор каталога.');
  return id;
}

export function ownerId(value: unknown): string | null {
  if (value == null) return null;
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !/^[1-9][0-9]{0,18}$/.test(String(value)) ||
    (String(value).length === 19 && String(value) > '9223372036854775807')
  ) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Неверный идентификатор компании или ТС.');
  }
  return String(value);
}

function shipmentIdentifier(value: unknown): string | null {
  if (value == null || value === '') return null;
  while (value && typeof value === 'object') {
    const reference = asRecord(value);
    value = reference.id ?? reference.value ?? reference.filterByTk;
  }
  return catalogIdentifier(value);
}

export function documentOwner(values: Record<string, unknown>) {
  const companyId = ownerId(values.companyId);
  const runId = ownerId(values.runId);
  const cargoOrderId = ownerId(values.cargoOrderId);
  const companyArea = values.companyArea;
  if (companyArea != null && (!isCompanyDocumentArea(companyArea) || !companyId || runId)) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку компании.');
  }
  return {
    companyId,
    runId,
    shipmentId: shipmentIdentifier(values.shipmentId),
    ...(cargoOrderId && { cargoOrderId }),
    ...(isCompanyDocumentArea(companyArea) && { companyArea }),
  };
}

export function draftTokenValue(values: Record<string, unknown>) {
  return values.draftToken ?? values.draft_token ?? values[PROCESS_DOCUMENTS_DRAFT_FIELD];
}

export function draftToken(values: Record<string, unknown>): string | null {
  const raw = draftTokenValue(values);
  const token = parseDraftToken(raw);
  if (raw != null && raw !== '' && !token) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Некорректный идентификатор черновика.');
  }
  return token;
}

export function requiredIdentifier(value: unknown, code: ProcessDocumentsErrorCode, message: string): string {
  const identifier = parseIdentifier(value);
  if (!identifier) {
    throw new ProcessDocumentsError(code, message);
  }
  return identifier;
}

export function fileTarget(values: Record<string, unknown>) {
  return {
    documentId: requiredIdentifier(values.documentId ?? values.id, 'DOCUMENT_NOT_FOUND', 'Документ не найден.'),
    draftToken: draftToken(values),
  };
}

export function folderTarget(values: Record<string, unknown>) {
  return {
    folderId: requiredIdentifier(values.folderId ?? values.id, 'FOLDER_NOT_FOUND', 'Папка документов не найдена.'),
    draftToken: draftToken(values),
  };
}
