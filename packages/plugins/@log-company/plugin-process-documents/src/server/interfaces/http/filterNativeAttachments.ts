/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Model } from '@nocobase/database';
import { documentRecordId, type DocumentSection } from '../../../contracts/processDocuments';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

type NativeSection = Extract<DocumentSection, 'corporate' | 'permits' | 'contracts'>;

export function nativeAttachmentSection(resource: unknown): NativeSection | undefined {
  if (resource === 'permit_documents' || resource === 'permit_documents.documents') return 'permits';
  if (resource === 'contracts' || resource === 'contracts.documents') return 'contracts';
  if (resource === 'our_companies' || resource === 'our_companies.documents') return 'corporate';
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  return value as Record<string, unknown>;
}

// Do not expose a signed URL, storage path or virtual URL getter to viewers.
export function attachmentMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(attachmentMetadata);
  const item = record(value instanceof Model ? value.dataValues : value);
  if (!item) return null;
  const allowed = ['id', 'title', 'extname', 'size', 'createdAt', 'updatedAt'];
  const metadata = Object.fromEntries(allowed.filter((key) => key in item).map((key) => [key, item[key]]));
  for (const field of ['createdBy', 'updatedBy']) {
    const user = item[field];
    const names = record(user instanceof Model ? user.dataValues : user);
    if (names) {
      metadata[field] = Object.fromEntries(
        ['nickname', 'username'].filter((key) => typeof names[key] === 'string').map((key) => [key, names[key]]),
      );
    }
  }
  const folders = record(item.meta)?.logCompanyDocumentFolders;
  if (Array.isArray(folders)) metadata.meta = { logCompanyDocumentFolders: folders };
  return metadata;
}

export function restrictAttachmentList(body: unknown) {
  const envelope = record(body);
  if (envelope && Array.isArray(envelope.rows)) return { ...envelope, rows: attachmentMetadata(envelope.rows) };
  if (envelope && 'data' in envelope) return { ...envelope, data: attachmentMetadata(envelope.data) };
  return attachmentMetadata(body);
}

export async function filterNativeAttachments(
  body: unknown,
  assertRead: (ownerId: string) => Promise<void | boolean>,
): Promise<void> {
  const envelope = record(body);
  const payload = envelope?.rows ?? envelope?.data ?? body;
  const rows = Array.isArray(payload) ? payload : [payload];

  // A missing owner ID must not leave an unverified attachment in the response.
  for (const row of rows) {
    const values = record(row instanceof Model ? row.dataValues : row);
    if (!values || !Object.prototype.hasOwnProperty.call(values, 'documents')) continue;
    const ownerId = documentRecordId(values.id);
    if (ownerId) {
      try {
        if ((await assertRead(ownerId)) === false) values.documents = attachmentMetadata(values.documents);
        continue;
      } catch (error) {
        if (
          !(error instanceof ProcessDocumentsError) ||
          (error.code !== 'DOCUMENT_ACCESS_DENIED' && error.code !== 'OWNER_NOT_FOUND')
        )
          throw error;
      }
    }
    delete values.documents;
  }
}
