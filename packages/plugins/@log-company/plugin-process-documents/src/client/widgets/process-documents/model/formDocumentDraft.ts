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
  type DocumentIdentifier,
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
  folderPath?: string[];
}

export interface StagedDocumentBatch extends FormDocumentBatch {
  folderId?: DocumentIdentifier | null;
  ancestors: string[];
}

export function targetsRemovedFolder(
  removal: FormDocumentRemoval,
  batch: Pick<StagedDocumentBatch, 'folderId' | 'ancestors' | 'emptyFolders'> & { files: { name: string }[] },
) {
  if (!removal.key.startsWith('folder:')) return false;
  if (batch.ancestors.includes(removal.key) || 'folder:' + batch.folderId === removal.key) return true;
  // A folder imported from above can merge into an existing branch without specifying its ID.
  if (!removal.folderPath?.length) return false;
  const index = batch.folderId == null ? -1 : removal.ancestors.indexOf('folder:' + batch.folderId);
  if (batch.folderId != null && index < 0) return false;
  const path = removal.folderPath.slice(index + 1).join('/');
  const prefix = path + '/';
  return (
    batch.files.some(({ name }) => name.startsWith(prefix)) ||
    !!batch.emptyFolders?.some((name) => name === path || name.startsWith(prefix))
  );
}

export function formRemovalHeader(collection: DocumentFormResource, id: string, removals: FormDocumentRemoval[]) {
  const scoped = collection !== 'contracts' && collection !== 'permit_documents';
  return [
    collection,
    id,
    ...removals.map(({ key, deletionVersion }) => (scoped ? key + ':' + deletionVersion : key)),
  ].join(',');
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
  const header = formRemovalHeader(collection, id, removals);
  // Все части заголовка состоят из ASCII. Учитываем также имя, разделитель и перевод строки.
  const headerSize = (FORM_DOCUMENT_REMOVALS_HEADER + ': ' + header + '\r\n').length;
  if (removals.length > MAX_DOCUMENT_UPLOAD_ENTRIES || headerSize > 8 * 1024) {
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

export function draftFolderContents(
  batches: StagedDocumentBatch[],
  ancestors: string[],
  path: string[],
  shipmentDraft: boolean,
) {
  const folders = new Map<string, { title: string; file_size: number; drafts: number }>();
  const addFolder = (title: string, size?: number) => {
    const folder = folders.get(title) ?? { title, file_size: 0, drafts: 0 };
    if (size !== undefined) {
      folder.drafts++;
      folder.file_size += size;
    }
    folders.set(title, folder);
  };
  if (shipmentDraft && !path.length) creationFolders.forEach((name) => addFolder(name));
  const files = batches.flatMap((batch) => {
    // У ТС и ДТ путь файла отсчитывается от целевой сохранённой папки, у вложений — от корня карточки.
    const index = batch.folderId == null ? -1 : ancestors.indexOf('folder:' + batch.folderId);
    if (batch.folderId != null && index < 0) return [];
    const relative = index === -1 ? path : path.slice(index + 1);
    const prefix = relative.length ? relative.join('/') + '/' : '';
    for (const name of batch.emptyFolders ?? []) {
      if (name.startsWith(prefix) && name.length > prefix.length) addFolder(name.slice(prefix.length).split('/')[0], 0);
    }
    return batch.files.flatMap((file) => {
      if (!file.name.startsWith(prefix)) return [];
      const name = file.name.slice(prefix.length);
      const slash = name.indexOf('/');
      if (slash !== -1) {
        addFolder(name.slice(0, slash), file.size);
        return [];
      }
      return [draftFileRow(file, name)];
    });
  });
  return { files, folders };
}

export function draftSummary(batches: StagedDocumentBatch[], removals: FormDocumentRemoval[]) {
  const addedFiles = batches.reduce((count, batch) => count + batch.files.length, 0);
  const addedFolders = batches.reduce((count, batch) => count + (batch.emptyFolders?.length ?? 0), 0);
  const deletedFolders = removals.filter(({ key }) => key.startsWith('folder:')).length;
  const changes = (files: number, folders: number, one: string, many: string) => {
    if (!files && !folders) return '';
    const message = files + folders === 1 ? one : many;
    const objects = [
      files ? `${files} ${plural(files, 'файл', 'файла', 'файлов')}` : '',
      folders ? `${folders} ${plural(folders, 'папка', 'папки', 'папок')}` : '',
    ];
    return message + ' ' + objects.filter(Boolean).join(' и ');
  };
  return [
    changes(addedFiles, addedFolders, 'добавится', 'добавятся'),
    changes(removals.length - deletedFolders, deletedFolders, 'удалится', 'удалятся'),
  ]
    .filter(Boolean)
    .join(', ');
}

function plural(count: number, one: string, few: string, many: string) {
  const last = count % 10;
  if (count % 100 >= 11 && count % 100 <= 14) return many;
  return last === 1 ? one : last >= 2 && last <= 4 ? few : many;
}
