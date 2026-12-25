/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { FilePreviewDialog, openFilePreviewTab } from '@log-company/plugin-communication-ui/client';
import { message } from 'antd';
import React from 'react';
import { getDocumentErrorText, type DocumentPreviewTarget } from '../../../entities/process-document';

export { documentActions, type DocumentPreviewTarget } from '../../../entities/process-document';

export async function downloadDocument(
  file: DocumentPreviewTarget,
  failed = (text: string) => {
    message.error(text);
  },
) {
  if (file.protectedPreview) return;
  if (file.download) return file.download(failed);
  // Custom attachment fields use their own NocoBase reader.
  const blob = await file.load();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export async function downloadWithFeedback(file: DocumentPreviewTarget | undefined) {
  if (!file) return;
  try {
    await downloadDocument(file);
  } catch (error) {
    message.error(getDocumentErrorText(error, 'Не удалось скачать документ.'));
  }
}

export function openDocumentTab(file: DocumentPreviewTarget) {
  return openFilePreviewTab(file.name, (close) => <DocumentPreviewDialog file={file} onClose={close} inTab />);
}

export function DocumentPreviewDialog({
  file,
  ...props
}: {
  file: DocumentPreviewTarget;
  onClose(): void;
  onRename?(): void;
  inTab?: boolean;
}) {
  return (
    <FilePreviewDialog
      {...props}
      file={file}
      onDownload={file.protectedPreview ? undefined : (failed) => downloadDocument(file, failed)}
    />
  );
}
