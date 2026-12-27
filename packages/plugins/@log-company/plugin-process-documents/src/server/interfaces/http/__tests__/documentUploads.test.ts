/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it } from 'vitest';
import { InvalidUploadError, processDocumentUpload } from '@log-company/plugin-file-storage';
import { PROCESS_DOCUMENTS_DRAFT_FIELD } from '../../../../contracts/processDocuments';
import { verifyProcessUpload } from '../documentUploads';

it.each(['draftToken', 'draft_token', PROCESS_DOCUMENTS_DRAFT_FIELD])(
  'ограничивает размер отдельного файла и пакета для черновика с полем %s',
  async (field) => {
    const draftToken = '0123456789abcdef';
    const values = { [field]: draftToken };
    const file = { path: 'untouched', originalname: 'файл.txt', size: processDocumentUpload.maxFileBytes };
    const batch = Array(Math.floor(processDocumentUpload.maxTotalBytes / file.size) + 1).fill(file);
    await expect(verifyProcessUpload([], values)).resolves.toEqual({ draftToken, files: [] });
    await expect(verifyProcessUpload([], { [field]: 'bad', shipmentId: '42' })).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SCOPE',
    });
    await expect(verifyProcessUpload([{ ...file, size: file.size + 1 }], values)).rejects.toThrow(InvalidUploadError);
    await expect(verifyProcessUpload(batch, values)).rejects.toThrow(InvalidUploadError);
  },
);
