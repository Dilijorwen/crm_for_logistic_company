/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { inspectUpload, processDocumentUpload, validateUploadBatch } from '@log-company/plugin-file-storage';
import type { UploadedDocumentFile } from '../../application/UploadProcessDocuments';
import { parseDraftToken } from '../../domain/documents/DocumentScope';
import { documentTransfer } from '../../infrastructure/storage/documentTransfer';
import { draftTokenValue } from './documentInput';
import { resolveUploadedFilePaths } from './UploadedDocumentName';

export interface UploadedFile {
  path: string;
  originalname: string;
  size: number;
}

export async function inspectDocumentUploads(
  files: readonly UploadedFile[],
  paths: unknown,
  profile: typeof processDocumentUpload,
  assertName?: (name: string) => void,
) {
  validateUploadBatch(files, profile);
  const filePaths = resolveUploadedFilePaths(paths, files);
  const verified: UploadedDocumentFile[] = [];
  for (const [index, { path, size }] of files.entries()) {
    const originalName = filePaths[index];
    assertName?.(originalName);
    const mimeType = await inspectUpload({ path, originalName, size }, profile);
    verified.push({ path, originalName, size, mimeType });
  }
  return verified;
}

export async function verifyProcessUpload(files: readonly UploadedFile[], values: Record<string, unknown>) {
  const token = draftTokenValue(values);
  const profile = token ? processDocumentUpload : documentTransfer;
  return { draftToken: parseDraftToken(token), files: await inspectDocumentUploads(files, values.filePaths, profile) };
}
