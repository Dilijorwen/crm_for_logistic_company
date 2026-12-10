/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { documentRecordId } from '../../../contracts/processDocuments';
import { catalogListPageSize, type CatalogListQuery } from '../../application/ReadCompanyFileCatalog';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

export function parseCatalogList(values: Record<string, unknown>): { query: CatalogListQuery; page: number } {
  const { kind, page, active } = values;
  const invalid = (): never => {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Некорректные параметры списка файлового менеджера.');
  };
  if (
    typeof page !== 'number' ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(page * catalogListPageSize)
  )
    return invalid();
  const id = (value: unknown) => documentRecordId(value) ?? invalid();
  const runId = values.runId === undefined ? undefined : id(values.runId);
  switch (kind) {
    case 'companies':
      return { query: { kind, runId }, page };
    case 'runs':
      return { query: { kind, companyId: id(values.companyId) }, page };
    case 'shipments':
      if (values.companyId !== undefined) return { query: { kind, companyId: id(values.companyId), runId }, page };
      if (runId) return { query: { kind, runId }, page };
      return invalid();
    case 'contracts':
      if (typeof active !== 'boolean') return invalid();
      return { query: { kind, companyId: id(values.companyId), active }, page };
    case 'contractAttachments':
      return { query: { kind, companyId: id(values.companyId), contractId: id(values.contractId) }, page };
    default:
      return invalid();
  }
}
