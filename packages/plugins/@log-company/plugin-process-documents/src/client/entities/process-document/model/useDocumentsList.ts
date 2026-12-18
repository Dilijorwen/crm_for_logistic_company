/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DocumentIdentifier,
  DocumentRequestScope,
  DocumentsListResponse,
} from '../../../../contracts/processDocuments';
import type { ProcessDocumentsApi } from '../api/ProcessDocumentsApi';
import { getDocumentErrorText, isDocumentAccessDenied } from '../lib/errorText';

const empty: DocumentsListResponse = {
  breadcrumbs: [],
  folders: [],
  files: [],
  permissions: { canWrite: false, canDelete: false },
};

export function useDocumentsList(
  api: ProcessDocumentsApi,
  scope: DocumentRequestScope | null,
  rootFolderId: DocumentIdentifier | null = null,
  initialFolderId = rootFolderId,
) {
  const ownerKey =
    scope && 'cargoOrderId' in scope
      ? `cargo:${scope.cargoOrderId}`
      : scope && 'runId' in scope && scope.runId !== undefined
        ? `run:${scope.runId}:company:${scope.companyId ?? ''}`
        : scope && 'companyId' in scope
          ? `company:${scope.companyId}:${'companyArea' in scope ? scope.companyArea ?? '' : ''}`
          : scope?.shipmentId !== undefined
            ? `shipment:${scope.shipmentId}`
            : scope
              ? `draft:${scope.draftToken}`
              : '';
  const scopeKey = JSON.stringify([ownerKey, rootFolderId]);
  const [location, setLocation] = useState<{ scopeKey: string; folderId: DocumentIdentifier | null }>({
    scopeKey: '',
    folderId: null,
  });
  const folderId = location.scopeKey === scopeKey ? location.folderId : initialFolderId;
  const requestKey = JSON.stringify([scopeKey, folderId]);
  const [result, setResult] = useState<{
    key: string;
    data: DocumentsListResponse;
    rootTitle?: string;
    rootPath?: string[];
  }>({
    key: '',
    data: empty,
  });
  const [status, setStatus] = useState<{ key: string; loading: boolean; error: string | null; forbidden?: boolean }>({
    key: '',
    loading: false,
    error: null,
  });
  const generation = useRef(0);
  const activeRequestKey = useRef<string | null>(requestKey);
  const setFolderId = useCallback(
    (value: DocumentIdentifier | null) => setLocation({ scopeKey, folderId: value ?? rootFolderId }),
    [scopeKey, rootFolderId],
  );

  const load = useCallback(async () => {
    if (activeRequestKey.current !== requestKey) return;
    const current = ++generation.current;
    if (!scope) return;
    setStatus({ key: requestKey, loading: true, error: null });
    try {
      const data = await api.list(scope, folderId);
      let rootTitle: string | undefined;
      let rootPath: string[] | undefined;
      if (rootFolderId !== null) {
        const rootIndex = data.breadcrumbs.findIndex((folder) => String(folder.id) === String(rootFolderId));
        if (rootIndex < 0) throw new Error('Настроенная папка отсутствует или недоступна.');
        rootTitle = data.breadcrumbs[rootIndex].title;
        rootPath = data.breadcrumbs.slice(0, rootIndex + 1).map(({ id }) => 'folder:' + id);
        data.breadcrumbs = data.breadcrumbs.slice(rootIndex + 1);
      }
      if (current !== generation.current) return;
      setResult({ key: requestKey, data, rootTitle, rootPath });
      setStatus({ key: requestKey, loading: false, error: null });
    } catch (error) {
      if (current !== generation.current) return;
      setStatus({
        key: requestKey,
        loading: false,
        error: getDocumentErrorText(error, 'Не удалось загрузить документы'),
        forbidden: isDocumentAccessDenied(error),
      });
    }
  }, [api, scope, folderId, requestKey, rootFolderId]);

  useEffect(() => {
    activeRequestKey.current = requestKey;
    load();
    return () => {
      generation.current += 1;
      activeRequestKey.current = null;
    };
  }, [load, requestKey]);

  const data = result.key === requestKey ? result.data : empty;
  const currentStatus = status.key === requestKey ? status : { loading: !!scope, error: null, forbidden: false };
  return {
    ...data,
    canWrite: !currentStatus.error && data.permissions.canWrite,
    canDelete: !currentStatus.error && data.permissions.canDelete,
    ...currentStatus,
    folderId,
    rootTitle: result.key === requestKey ? result.rootTitle : undefined,
    rootPath: result.key === requestKey ? result.rootPath : undefined,
    setFolderId,
    load,
  };
}
