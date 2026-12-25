/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import type { CatalogId, CatalogItem } from '../../../../contracts/documentCatalog';
import type { ProtectedPreview } from '../../../../contracts/protectedPreview';
import { DocumentArchiveApi, type DocumentDownloadSource } from './DocumentArchiveApi';
import type { DocumentsCatalogApi } from './DocumentsCatalogApi';
import { recordDocuments, type RecordAttachmentsApi } from './RecordAttachmentsApi';

export interface DocumentPreviewTarget {
  chatSource?: { kind: string; id: string; ownerId?: string; companyId?: string };
  name: string;
  size?: number;
  load(signal?: AbortSignal): Promise<Blob>;
  download?: (failed: (text: string) => void) => Promise<void>;
  protectedPreview?: (signal: AbortSignal) => Promise<ProtectedPreview>;
}

type PreviewSource =
  | { documentId: CatalogId; draftToken?: string }
  | { collection: string; recordId: CatalogId; attachmentId: CatalogId; companyId?: CatalogId };

function downloadSource(source: PreviewSource): DocumentDownloadSource | undefined {
  if ('documentId' in source) return { source: 'document', ...source };
  const { collection, recordId, attachmentId, companyId } = source;
  if (companyId != null && collection === 'permit_documents')
    return { source: 'permit', companyId, permitId: recordId, attachmentId };
  if (companyId != null && collection === 'contracts')
    return { source: 'contract', companyId, contractId: recordId, attachmentId };
  if (['permit_documents', 'contracts', 'our_companies'].includes(collection))
    return { source: 'attachment', collection, recordId, attachmentId };
}

export function documentActions(
  client: APIClient,
  file: { canDownload?: boolean },
  source: PreviewSource,
  native = true,
): Pick<DocumentPreviewTarget, 'download' | 'protectedPreview'> {
  if (file.canDownload === false)
    return {
      protectedPreview: async (signal: AbortSignal) => {
        const { data } = await client.request<{ data: ProtectedPreview }>({
          url: 'processDocuments:preview',
          method: 'post',
          data: source,
          signal,
        });
        return data.data;
      },
    };
  const request = native && downloadSource(source);
  return request ? { download: (failed) => new DocumentArchiveApi(client).downloadFile(request, failed) } : {};
}

type PreviewFile = Pick<CatalogItem, 'id' | 'title' | 'file_size' | 'canDownload'>;

function previewTarget(
  client: APIClient,
  file: PreviewFile,
  source: PreviewSource,
  load: DocumentPreviewTarget['load'],
  native = true,
): DocumentPreviewTarget {
  const chatSource =
    'documentId' in source
      ? !source.draftToken
        ? { kind: 'document', id: String(source.documentId) }
        : undefined
      : native && downloadSource(source)
        ? {
            kind: source.collection,
            id: String(source.attachmentId),
            ownerId: String(source.recordId),
            ...(source.companyId != null && { companyId: String(source.companyId) }),
          }
        : undefined;
  return {
    name: file.title,
    size: file.file_size,
    load,
    ...(chatSource && { chatSource }),
    ...documentActions(client, file, source, native),
  };
}

export function processDocumentTarget(client: APIClient, file: PreviewFile, draftToken?: string) {
  const source = { documentId: file.id, ...(draftToken !== undefined && { draftToken }) };
  return previewTarget(client, file, source, async (signal) => {
    const response = await client.request<Blob>({
      url: 'processDocuments:download',
      method: 'get',
      params: source,
      responseType: 'blob',
      signal,
    });
    return response.data;
  });
}

export function recordAttachmentTarget(
  client: APIClient,
  file: PreviewFile,
  owner: { collection: string; recordId: CatalogId },
  field?: { reader: Pick<RecordAttachmentsApi, 'open'>; native: boolean },
) {
  const reader = field?.reader ?? recordDocuments(client, owner.collection, owner.recordId);
  return previewTarget(
    client,
    file,
    { ...owner, attachmentId: file.id },
    (signal) => reader.open(file.id, signal),
    field?.native,
  );
}

export function catalogAttachmentTarget(
  client: APIClient,
  catalog: Pick<DocumentsCatalogApi, 'openCatalogAttachment' | 'openPermitCatalogFile'>,
  file: PreviewFile,
  owner: { collection: 'contracts' | 'permit_documents'; recordId: CatalogId; companyId?: CatalogId },
) {
  return previewTarget(client, file, { ...owner, attachmentId: file.id }, async (signal) => {
    const { companyId, collection, recordId } = owner;
    if (companyId === undefined) throw new Error('Не удалось определить компанию документа.');
    if (collection === 'contracts')
      return catalog.openCatalogAttachment({ companyId, contractId: recordId }, file.id, signal);
    return catalog.openPermitCatalogFile(companyId, recordId, file.id, signal);
  });
}
