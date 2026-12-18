/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { processDocumentUpload } from '@log-company/plugin-file-storage';

// Saved files use streaming storage. Form drafts retain their own bounded upload policy.
export const documentTransfer = {
  ...processDocumentUpload,
  maxFileBytes: Number.MAX_SAFE_INTEGER,
  maxTotalBytes: Number.MAX_SAFE_INTEGER,
};

export async function temporarySpace() {
  const stats = await statfs(tmpdir(), { bigint: true });
  const free = stats.bavail * stats.bsize;
  return Number(free > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : free);
}
