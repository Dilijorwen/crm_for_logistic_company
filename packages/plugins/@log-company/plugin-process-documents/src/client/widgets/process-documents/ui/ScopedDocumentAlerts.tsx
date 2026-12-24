/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { Alert, Button } from 'antd';
import type { ProcessDocumentsApi } from '../../../entities/process-document';
import type { ScopedFolderNavigation } from '../model/useScopedFolderNavigation';
import { DocumentIntegrityDialog, issueText } from './DocumentIntegrityDialog';

export function ScopedDocumentAlerts({
  api,
  navigation,
  canCheck,
  uploadDenied,
  hasPendingDraft,
  reportChange,
}: {
  api: ProcessDocumentsApi;
  navigation: ScopedFolderNavigation;
  canCheck: boolean;
  uploadDenied: boolean;
  hasPendingDraft: boolean;
  reportChange?: () => void;
}) {
  const [checkingId, setCheckingId] = useState<string>();
  const { listing, cargo } = navigation;
  const { error, loading, storageIssue, unavailableFiles, load } = listing;
  return (
    <>
      {cargo.error && (
        <Alert type="warning" message={cargo.error} action={<Button onClick={cargo.retry}>Повторить</Button>} />
      )}
      {error ? (
        <Alert
          type="warning"
          showIcon
          message={error}
          action={
            <Button loading={loading} onClick={load}>
              Повторить
            </Button>
          }
        />
      ) : null}
      {!error && storageIssue && (
        <Alert
          type="warning"
          showIcon
          message={issueText[storageIssue]}
          action={
            <Button loading={loading} onClick={load}>
              Проверить повторно
            </Button>
          }
        />
      )}
      {!error && !!unavailableFiles?.length && (
        <Alert
          type="warning"
          showIcon
          message="Недоступные документы"
          description={
            <div style={{ maxHeight: 160, overflow: 'auto' }}>
              {unavailableFiles.map((file) => (
                <div key={file.id} style={{ overflowWrap: 'anywhere' }}>
                  <strong>{file.title}</strong> — {issueText[file.reason]}
                  {canCheck && (
                    <Button type="link" disabled={loading} onClick={() => setCheckingId(file.id)}>
                      Проверить
                    </Button>
                  )}
                </div>
              ))}
            </div>
          }
        />
      )}
      {checkingId && canCheck && (
        <DocumentIntegrityDialog
          api={api}
          documentId={checkingId}
          onChanged={() => {
            reportChange?.();
            return load();
          }}
          onClose={() => setCheckingId(undefined)}
        />
      )}
      {uploadDenied && <Alert type="info" showIcon message="У вас нет права загружать документы в разделе ВЭД." />}
      {hasPendingDraft ? (
        <Alert type="info" showIcon message="Документы будут прикреплены к карточке ДТ после сохранения формы." />
      ) : null}
    </>
  );
}
