/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { catalogIdentifier } from './catalogFolders';
import { contractStatusSections } from '../../../../contracts/processDocuments';
import { recordDocuments } from './RecordAttachmentsApi';

export { catalogIdentifier };

import type { CatalogFolder, CatalogId, CatalogItem } from '../../../../contracts/documentCatalog';
export type { CatalogFolder, CatalogId, CatalogItem } from '../../../../contracts/documentCatalog';

export type CatalogQuery =
  | { kind: 'companies'; runId?: CatalogId }
  | { kind: 'runs'; companyId: CatalogId }
  | { kind: 'shipments'; companyId: CatalogId; runId?: CatalogId }
  | { kind: 'shipments'; companyId?: undefined; runId: CatalogId }
  | { kind: 'contracts'; companyId: CatalogId; active: boolean }
  | { kind: 'permitAttachments'; companyId: CatalogId; permitIds: CatalogId[] }
  | { kind: 'attachments'; permitId: CatalogId }
  | { kind: 'contractAttachments'; companyId: CatalogId; contractId: CatalogId };

export const catalogPageSize = 25;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function catalogResponse(data: unknown): Record<string, unknown> {
  return record(record(data).data ?? data);
}

function validMetadata({ createdAt, updatedAt, author, updatedByName }: Record<string, unknown>) {
  return [createdAt, updatedAt, author, updatedByName].every(
    (value) => value === undefined || typeof value === 'string',
  );
}

function isCatalogFolder(value: unknown): value is CatalogFolder {
  const folder = record(value);
  const { id, title, children, items, cards, attachments } = folder;
  return (
    typeof id === 'string' &&
    typeof title === 'string' &&
    validMetadata(folder) &&
    (children === undefined || (Array.isArray(children) && children.every(isCatalogFolder))) &&
    (items === undefined ||
      (Array.isArray(items) &&
        items.every((run) => {
          const linked = record(run).cards;
          return isCatalogFile(run) && (linked === undefined || (Array.isArray(linked) && linked.every(isCatalogFile)));
        }))) &&
    (cards === undefined || (Array.isArray(cards) && cards.every(isCatalogFile))) &&
    (attachments === undefined ||
      (Array.isArray(attachments) && attachments.every((value) => catalogIdentifier(value) !== undefined)))
  );
}

function isCatalogFile(value: unknown): value is CatalogItem {
  const file = record(value);
  const { id, title, file_size, canDownload, isActive, visibleSections } = file;
  return (
    (file.hiddenContractStatuses === undefined ||
      (Array.isArray(file.hiddenContractStatuses) &&
        file.hiddenContractStatuses.every((value) => contractStatusSections.includes(value)))) &&
    catalogIdentifier(id) !== undefined &&
    typeof title === 'string' &&
    (isActive === undefined || typeof isActive === 'boolean') &&
    (visibleSections === undefined ||
      (Array.isArray(visibleSections) && visibleSections.every((key) => typeof key === 'string'))) &&
    validMetadata(file) &&
    (canDownload === undefined || typeof canDownload === 'boolean') &&
    (file_size === undefined || typeof file_size === 'number')
  );
}

function permitAttachment(item: CatalogItem, attachmentOwnerId: CatalogId): CatalogItem {
  const { id, title, createdAt, updatedAt, file_size, canDownload, author, updatedByName } = item;
  return { id, title, createdAt, updatedAt, file_size, canDownload, author, updatedByName, attachmentOwnerId };
}

export class DocumentsCatalogApi {
  constructor(private readonly api: APIClient) {}

  async companySizes(companyId: CatalogId, signal: AbortSignal) {
    const { data } = await this.api.request({
      url: 'processDocuments:companyFolderSizes',
      method: 'post',
      data: { companyId },
      signal,
      skipNotify: true,
    });
    const result: Record<string, number> = {};
    for (const [key, size] of Object.entries(record(catalogResponse(data).sizes))) {
      if (typeof size === 'number' && Number.isSafeInteger(size) && size >= 0) result[key] = size;
    }
    return result;
  }

  async folders(...[kind, companyId]: ['runs' | 'permits', CatalogId] | ['processes']): Promise<CatalogFolder[]> {
    const { data } = await this.api.request({
      url: kind === 'permits' ? 'processDocuments:permitCatalogFolders' : 'processDocuments:catalogRunFolders',
      method: 'post',
      data: kind === 'processes' ? { processes: true } : { companyId },
    });
    const { folders } = catalogResponse(data);
    if (!Array.isArray(folders) || !folders.every(isCatalogFolder))
      throw new Error('Сервер вернул некорректный список папок.');
    return folders;
  }

  async list(query: CatalogQuery, page: number): Promise<{ rows: CatalogItem[]; total: number; incomplete?: boolean }> {
    if (query.kind === 'permitAttachments') {
      const { rows, total, incomplete } = await this.listPermitAttachments(query.companyId, query.permitIds);
      return { rows: rows.slice((page - 1) * catalogPageSize, page * catalogPageSize), total, incomplete };
    }
    if (query.kind === 'attachments') {
      const result = await recordDocuments(this.api, 'permit_documents', query.permitId).load({ includeAuthor: true });
      if (result.hidden) throw new Error('Нет доступа к вложениям разрешительного документа.');
      const rows = result.files.map((file) => permitAttachment(file, query.permitId));
      return {
        rows: rows.slice((page - 1) * catalogPageSize, page * catalogPageSize),
        total: rows.length,
        incomplete: false,
      };
    }
    const { data } = await this.api.request({
      url: 'processDocuments:catalogList',
      method: 'post',
      data: { ...query, page },
    });
    const { data: rows, meta } = record(data);
    const { total } = record(meta);
    if (
      !Array.isArray(rows) ||
      !rows.every(isCatalogFile) ||
      typeof total !== 'number' ||
      !Number.isSafeInteger(total) ||
      total < 0
    )
      throw new Error('Сервер вернул некорректный список.');
    return { rows, total };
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
        for (const item of items) {
          const id = String(item.id);
          if (!files.has(id)) files.set(id, permitAttachment(item, permitId));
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

  async openCatalogAttachment(
    owner: { companyId: CatalogId; contractId: CatalogId },
    attachmentId: CatalogId,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const response = await this.api.request<Blob>({
      url: 'processDocuments:openCatalogAttachment',
      method: 'post',
      data: { ...owner, attachmentId },
      responseType: 'blob',
      signal,
    });
    return response.data;
  }
}
