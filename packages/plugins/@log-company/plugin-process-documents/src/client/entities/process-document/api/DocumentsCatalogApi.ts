/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { catalogIdentifier, runCatalogFolders, runCatalogTitle } from './catalogFolders';
import { RecordAttachmentsApi } from './RecordAttachmentsApi';

export { catalogIdentifier };

import type { CatalogFolder, CatalogId, CatalogItem } from '../../../../contracts/documentCatalog';
export type { CatalogFolder, CatalogId, CatalogItem } from '../../../../contracts/documentCatalog';

export type CatalogQuery =
  | { kind: 'companies'; runId?: CatalogId }
  | { kind: 'runs'; companyId: CatalogId }
  | { kind: 'shipments'; companyId: CatalogId; runId?: CatalogId }
  | { kind: 'shipments'; companyId?: undefined; runId: CatalogId }
  | { kind: 'permits'; companyId: CatalogId }
  | { kind: 'contracts'; companyId: CatalogId; active: boolean }
  | { kind: 'permitAttachments'; companyId: CatalogId; permitIds: CatalogId[] }
  | { kind: 'attachments'; permitId: CatalogId }
  | { kind: 'companyAttachments'; companyId: CatalogId };

type AttachmentQuery = Extract<CatalogQuery, { kind: 'attachments' | 'companyAttachments' }>;

export const catalogPageSize = 25;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function catalogResponse(data: unknown): Record<string, unknown> {
  return record(record(data).data ?? data);
}

function isPermitFolder(value: unknown): value is CatalogFolder {
  const { id, title, children, attachments } = record(value);
  return (
    typeof id === 'string' &&
    typeof title === 'string' &&
    (children === undefined || (Array.isArray(children) && children.every(isPermitFolder))) &&
    (attachments === undefined ||
      (Array.isArray(attachments) && attachments.every((value) => catalogIdentifier(value) !== undefined)))
  );
}

function isCatalogFile(value: unknown): value is CatalogItem {
  const { id, title, createdAt, file_size, author } = record(value);
  return (
    catalogIdentifier(id) !== undefined &&
    typeof title === 'string' &&
    (createdAt === undefined || typeof createdAt === 'string') &&
    (file_size === undefined || typeof file_size === 'number') &&
    (author === undefined || typeof author === 'string')
  );
}

function queryOptions(query: Exclude<CatalogQuery, { kind: 'permitAttachments' | 'attachments' }>) {
  switch (query.kind) {
    case 'companies':
      return {
        resource: 'our_companies',
        label: 'name',
        filter: query.runId ? { 'shipments.runs.id': query.runId } : undefined,
      };
    case 'runs':
      return { resource: 'transport_runs', label: 'run_number', filter: { 'shipments.company_id': query.companyId } };
    case 'shipments':
      return {
        resource: 'shipments',
        label: 'shipment_number',
        filter: {
          ...(query.companyId !== undefined && { company_id: query.companyId }),
          'runs.id': query.runId ?? null,
        },
      };
    case 'permits':
      return { resource: 'permit_documents', label: 'title', filter: { company_id: query.companyId } };
    case 'contracts':
      return {
        resource: 'contracts',
        label: 'name',
        filter: {
          'importers.id': query.companyId,
          ...(query.active ? { is_active: true } : { $or: [{ is_active: false }, { is_active: null }] }),
        },
      };
    case 'companyAttachments':
      return { resource: 'our_companies.documents', label: 'title', parentId: query.companyId };
  }
}

export class DocumentsCatalogApi {
  constructor(private readonly api: APIClient) {}

  async folders(kind: 'runs' | 'permits', companyId: CatalogId): Promise<CatalogFolder[]> {
    if (kind === 'permits') {
      const { data } = await this.api.request({
        url: 'processDocuments:permitCatalogFolders',
        method: 'post',
        data: { companyId },
      });
      const { folders } = catalogResponse(data);
      if (!Array.isArray(folders) || !folders.every(isPermitFolder))
        throw new Error('Сервер вернул некорректный список папок.');
      return folders;
    }
    const resource = queryOptions({ kind, companyId });
    const rows: Record<string, unknown>[] = [];
    const pageSize = 100;
    for (let page = 1; ; page++) {
      const response = await this.api.resource(resource.resource).list({
        page,
        pageSize,
        sort: ['id'],
        filter: resource.filter,
        fields: ['id', 'run_number'],
        appends: ['shipments.createdAt', 'vehicle.registration_number'],
      });
      const data = record(response.data);
      if (!Array.isArray(data.data)) throw new Error('Сервер вернул некорректный список.');
      rows.push(...data.data.map(record));
      const count = record(data.meta).count;
      if (!data.data.length || (typeof count === 'number' ? rows.length >= count : data.data.length < pageSize)) break;
    }
    return runCatalogFolders(rows);
  }

  async list(query: CatalogQuery, page: number): Promise<{ rows: CatalogItem[]; total: number; incomplete?: boolean }> {
    if (query.kind === 'permitAttachments') {
      const { rows, total, incomplete } = await this.listPermitAttachments(query.companyId, query.permitIds);
      return { rows: rows.slice((page - 1) * catalogPageSize, page * catalogPageSize), total, incomplete };
    }
    if (query.kind === 'attachments') {
      const result = await this.permitFiles(query.permitId).load({ includeAuthor: true });
      if (result.hidden) throw new Error('Нет доступа к вложениям разрешительного документа.');
      const rows = result.files.map(({ id, title, createdAt, file_size, author }) => ({
        id,
        title,
        createdAt,
        file_size,
        author,
        attachmentOwnerId: query.permitId,
      }));
      return {
        rows: rows.slice((page - 1) * catalogPageSize, page * catalogPageSize),
        total: rows.length,
        incomplete: false,
      };
    }
    const options = queryOptions(query);
    const isAttachment = query.kind === 'companyAttachments';
    const response = await this.api.resource(options.resource, options.parentId).list({
      page,
      pageSize: catalogPageSize,
      sort: [options.label, 'id'],
      filter: options.filter,
      ...(isAttachment ? {} : { fields: ['id', options.label, 'createdAt'] }),
      appends: [
        'createdBy.nickname',
        'createdBy.username',
        ...(query.kind === 'runs' ? ['vehicle.registration_number'] : []),
      ],
    });
    const data = record(response.data);
    if (!Array.isArray(data.data)) throw new Error('Сервер вернул некорректный список.');
    const rows = data.data.flatMap((value) => {
      const item = record(value);
      const id = catalogIdentifier(item.id);
      if (id === undefined) return [];
      const creator = record(item.createdBy);
      const author = creator.nickname || creator.username;
      const metadata = {
        ...(typeof item.createdAt === 'string' && { createdAt: item.createdAt }),
        ...(typeof author === 'string' && { author }),
        ...(typeof item.size === 'number' && { file_size: item.size }),
      };
      if (query.kind === 'runs') return [{ id, title: runCatalogTitle(item, id), ...metadata }];
      const name = item[options.label] ?? (isAttachment ? item.filename : undefined);
      const prefix = query.kind === 'shipments' ? 'Поставка №' : '';
      const title = typeof name === 'string' || typeof name === 'number' ? `${prefix}${name}` : String(id);
      const extension = isAttachment && typeof item.extname === 'string' ? item.extname : '';
      return [
        { id, title: title.toLowerCase().endsWith(extension.toLowerCase()) ? title : title + extension, ...metadata },
      ];
    });
    const count = record(data.meta).count;
    return { rows, total: typeof count === 'number' ? count : rows.length };
  }

  async listPermitAttachments(
    companyId: CatalogId,
    permitIds: CatalogId[],
  ): Promise<{ rows: CatalogItem[]; total: number; incomplete: boolean }> {
    const files = new Map<string, CatalogItem>();
    let failed = false;
    let hasReadablePermit = false;
    let lastError: unknown;
    for (const permitId of permitIds) {
      try {
        const { data } = await this.api.request({
          url: 'processDocuments:permitCatalogFiles',
          method: 'post',
          data: { companyId, permitId },
        });
        const items = catalogResponse(data).files;
        if (!Array.isArray(items) || !items.every(isCatalogFile))
          throw new Error('Сервер вернул некорректный список файлов.');
        hasReadablePermit = true;
        for (const { id, title, createdAt, file_size, author } of items) {
          if (!files.has(String(id)))
            files.set(String(id), { id, title, createdAt, file_size, author, attachmentOwnerId: permitId });
        }
      } catch (error) {
        failed = true;
        lastError = error;
      }
    }
    if (failed && !hasReadablePermit) throw lastError;
    const rows = [...files.values()].sort(
      (a, b) =>
        a.title.localeCompare(b.title, 'ru') || String(a.id).localeCompare(String(b.id), 'ru', { numeric: true }),
    );
    return { rows, total: files.size, incomplete: failed };
  }

  async openPermitCatalogFile(
    companyId: CatalogId,
    permitId: CatalogId,
    attachmentId: CatalogId,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const response = await this.api.request<Blob>({
      url: 'processDocuments:openPermitCatalogFile',
      method: 'post',
      data: { companyId, permitId, attachmentId },
      responseType: 'blob',
      signal,
    });
    return response.data;
  }

  private permitFiles(id: CatalogId) {
    return new RecordAttachmentsApi(this.api, 'permit_documents', id, 'documents', true, 'main');
  }

  async attachmentDownload(query: AttachmentQuery, attachmentId: CatalogId): Promise<string> {
    let url: unknown;
    if (query.kind === 'attachments') {
      const { files } = await this.permitFiles(query.permitId).load();
      url = files.find((file) => String(file.id) === String(attachmentId))?.url;
    } else {
      const { resource, parentId } = queryOptions(query);
      const response = await this.api.resource(resource, parentId).get({ filterByTk: attachmentId });
      url = record(record(response.data).data).url;
    }
    if (typeof url !== 'string' || !url) throw new Error('Ссылка на файл недоступна.');
    const target = new URL(url, window.location.origin);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') throw new Error('Недопустимый адрес файла.');
    return target.href;
  }
}
