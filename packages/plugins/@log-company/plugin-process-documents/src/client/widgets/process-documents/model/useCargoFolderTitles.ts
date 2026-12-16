/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { useEffect, useMemo, useState } from 'react';
import { documentRecordId } from '../../../../contracts/processDocuments';
import { isDocumentAccessDenied } from '../../../entities/process-document';

export function isCargoReferenceUnavailable(error: unknown) {
  return isDocumentAccessDenied(error) || (error as { response?: { status?: number } })?.response?.status === 404;
}

export function useCargoFolderTitles(clientIds: string[]) {
  const api = useAPIClient();
  const role = api.auth?.role;
  const token = api.auth?.token;
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(() => ({ clientIds, role, token, attempt }), [clientIds, role, token, attempt]);
  const [result, setResult] = useState<{ query: typeof query; names?: Map<string, string>; error?: boolean }>();

  useEffect(() => {
    if (!query.clientIds.length) return;
    let current = true;
    async function read() {
      // A name appended to an order may bypass the directory's own row and field permissions.
      const response = await api.resource('russian_clients').list(
        {
          fields: ['id', 'name'],
          filter: { id: { $in: query.clientIds } },
          paginate: false,
        },
        { skipNotify: true },
      );
      const rows: { id: string | number; name?: string | null }[] = response.data.data;
      const names = new Map<string, string>();
      for (const row of rows) {
        const id = documentRecordId(row.id);
        const name = typeof row.name === 'string' ? row.name.trim() : '';
        if (id && name) names.set(id, name);
      }
      if (current) setResult({ query, names });
    }
    read().catch((error) => {
      if (current) setResult({ query, error: !isCargoReferenceUnavailable(error) });
    });
    return () => {
      current = false;
    };
  }, [api, query]);

  const active = result?.query === query ? result : undefined;
  return {
    title(orderId: string, clientId?: string) {
      const name = clientId && active?.names?.get(clientId);
      return 'КГ-' + orderId + (name ? ' — ' + name : '');
    },
    error: active?.error,
    retry: () => setAttempt((value) => value + 1),
  };
}
