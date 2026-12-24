/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { FlowModel, SingleRecordResource } from '@nocobase/flow-engine';
import type { FormInstance } from 'antd';
import {
  FORM_DOCUMENT_REMOVALS_HEADER,
  MAX_DOCUMENT_UPLOAD_ENTRIES,
  documentRecordId,
  isDocumentDeletionVersion,
  type DocumentRequestScope,
  type DocumentFormResource,
} from '../../../../contracts/processDocuments';
import type { FormDocumentBatch, ProcessDocumentDto } from '../../../entities/process-document';

export interface DocumentFormBinding {
  model: FlowModel;
  resource: SingleRecordResource;
}

export interface ShipmentDocumentDraftBinding {
  form: FormInstance;
  companyPath(): (string | number)[];
  setTokens(tokens: string[]): void;
}

export interface FormDocumentSource {
  resource: DocumentFormResource;
  findForm?: () => DocumentFormBinding | undefined;
  shipmentDraft?: ShipmentDocumentDraftBinding;
  draftCompany?: unknown;
}

export interface FormDocumentRemoval {
  key: string;
  deletionVersion?: string;
  ancestors: string[];
}

export function prepareFormRemoval(
  collection: DocumentFormResource,
  id: string,
  previous: FormDocumentRemoval[],
  removal: FormDocumentRemoval,
) {
  const scoped = collection !== 'contracts' && collection !== 'permit_documents';
  if (scoped && !isDocumentDeletionVersion(removal.deletionVersion)) {
    throw new Error('Не удалось проверить версию документа. Откройте форму заново.');
  }
  if (previous.some(({ key }) => removal.ancestors.includes(key))) {
    throw new Error('Родительская папка уже отмечена для удаления.');
  }
  const removals = previous.filter(({ key, ancestors }) => key !== removal.key && !ancestors.includes(removal.key));
  removals.push(removal);
  const entries = removals.map(({ key, deletionVersion }) => (scoped ? key + ':' + deletionVersion : key));
  const header = [collection, id, ...entries].join(',');
  // Все части заголовка состоят из ASCII. Учитываем также имя, разделитель и перевод строки.
  const headerSize = (FORM_DOCUMENT_REMOVALS_HEADER + ': ' + header + '\r\n').length;
  if (entries.length > MAX_DOCUMENT_UPLOAD_ENTRIES || headerSize > 8 * 1024) {
    throw new Error('Выбрано слишком много файлов и папок. Сохраните форму и продолжите удаление.');
  }
  return { removals, header };
}

export const catalogAttachmentsChanged = 'log-company:catalog:attachments:changed';

export function recordAttachmentsChangedEvent(collection: string, recordId: string | number) {
  return `log-company:${collection}:${recordId}:documents:changed`;
}

export function documentOwner(scope: DocumentRequestScope | null) {
  if (!scope) return;
  if (scope.shipmentId != null) return { resource: 'shipments', id: scope.shipmentId };
  if ('runId' in scope && scope.runId != null) return { resource: 'transport_runs', id: scope.runId };
  if ('cargoOrderId' in scope && scope.cargoOrderId != null)
    return { resource: 'cargo_orders', id: scope.cargoOrderId };
  if ('companyId' in scope && scope.companyId != null)
    return {
      resource:
        'companyArea' in scope && scope.companyArea?.startsWith('contract:') ? scope.companyArea : 'our_companies',
      id: scope.companyId,
    };
}

export function permitAttachmentsChangedEvent(recordId: string | number) {
  return recordAttachmentsChangedEvent('permit_documents', recordId);
}

export function formRecordId(form: DocumentFormBinding | undefined) {
  return documentRecordId(form?.resource.getMeta('currentFilterByTk') ?? form?.resource.getFilterByTk());
}

function formCompanyId(binding: DocumentFormBinding | undefined): string | undefined {
  const values = binding?.model.context?.formValues as { company?: unknown; company_id?: unknown } | undefined;
  if (!values) return;
  return values.company === undefined ? documentRecordId(values.company_id) : companyRecordId(values.company);
}

function companyRecordId(company: unknown) {
  return documentRecordId(company && typeof company === 'object' && 'id' in company ? company.id : company);
}

export function draftLocation({ resource, findForm, shipmentDraft, draftCompany }: FormDocumentSource) {
  const form = resource === 'shipments' || resource === 'transport_runs' ? findForm?.() : undefined;
  const isNew = Boolean(shipmentDraft) || form?.resource.isNewRecord === true;
  const recordId = isNew ? null : formRecordId(form);
  const companyId = shipmentDraft
    ? companyRecordId(draftCompany)
    : resource === 'shipments' && isNew
      ? formCompanyId(form)
      : undefined;
  return {
    recordId,
    companyId,
    isCreatingDocuments: Boolean(shipmentDraft) || (resource === 'transport_runs' && isNew),
  };
}

export function draftFileRow(file: FormDocumentBatch['files'][number], name = file.name): ProcessDocumentDto {
  return { id: file.id, title: name, file_size: file.size, original_filename: file.name.split('/').at(-1) };
}

const creationFolders = ['Декларанты', 'Менеджеры'] as const;

export function draftFolderContents(batches: FormDocumentBatch[], folder: string | null, shipmentDraft: boolean) {
  const prefix = folder ? `${folder}/` : '';
  const breadcrumbs =
    folder?.split('/').map((title, index, parts) => ({
      id: parts.slice(0, index + 1).join('/'),
      title,
    })) ?? [];
  const sizes = new Map<string, number>();
  const folderNames = new Set<string>(shipmentDraft && folder === null ? creationFolders : []);
  const files = batches.flatMap((batch) => {
    for (const path of batch.emptyFolders ?? []) {
      if (path.startsWith(prefix) && path.length > prefix.length)
        folderNames.add(path.slice(prefix.length).split('/')[0]);
    }
    return batch.files.flatMap((file) => {
      if (!file.name.startsWith(prefix)) return [];
      const name = file.name.slice(prefix.length);
      const slash = name.indexOf('/');
      if (slash !== -1) {
        const child = name.slice(0, slash);
        folderNames.add(child);
        sizes.set(child, (sizes.get(child) ?? 0) + file.size);
        return [];
      }
      return [draftFileRow(file, name)];
    });
  });
  const folders = [...folderNames].map((title) => ({ id: prefix + title, title, file_size: sizes.get(title) ?? 0 }));
  return { files, folders, breadcrumbs };
}
