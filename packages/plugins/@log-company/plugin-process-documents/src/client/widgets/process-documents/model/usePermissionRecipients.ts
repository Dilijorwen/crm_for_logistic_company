/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import type { DocumentAccessRule } from '../../../../contracts/processDocuments';
import { getDocumentErrorText } from '../../../entities/process-document';
import type { Recipient } from './permissionMatrix';

export const allRecipients = 'group:all';
const pageSize = 100;

export function usePermissionRecipients() {
  const [kind, setKind] = useState<DocumentAccessRule['kind']>('role');
  const [selection, setSelection] = useState({ role: allRecipients, user: allRecipients });
  return {
    ...usePermissionRecipientList(kind),
    kind,
    setKind,
    selection: selection[kind],
    setSelection: (id: string) => setSelection((old) => ({ ...old, [kind]: id })),
  };
}

export function usePermissionRecipientList(kind: DocumentAccessRule['kind']) {
  const api = useAPIClient();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ kind: typeof kind; recipients?: Recipient[]; error?: string }>();
  useEffect(() => {
    let active = true;
    async function load() {
      const recipients = new Map<string, Recipient>();
      const fields = kind === 'role' ? ['name', 'title'] : ['id', 'nickname', 'username'];
      for (let page = 1; active; page++) {
        const response = await api.resource(kind === 'role' ? 'roles' : 'users').list({
          fields,
          sort: [fields[0]],
          page,
          pageSize,
          ...(kind === 'user' && { appends: ['roles.name'] }),
        });
        const rows: unknown = response.data?.data;
        if (!Array.isArray(rows)) throw new Error('Сервер вернул некорректный список получателей.');
        const previousCount = recipients.size;
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const identifier: unknown = kind === 'role' ? row.name : row.id;
          if (typeof identifier !== 'string' && typeof identifier !== 'number')
            throw new Error('Получатель доступа не имеет идентификатора.');
          const subject = String(identifier);
          const title = String((kind === 'role' ? row.title : row.nickname || row.username) || subject).replace(
            /^\{\{\s*t\(["']([^"']+)["']\)\s*\}\}$/,
            '$1',
          );
          const roles =
            kind === 'role'
              ? [subject]
              : Array.isArray(row.roles)
                ? row.roles.flatMap((role: { name?: unknown } | null) =>
                    typeof role?.name === 'string' ? [role.name] : [],
                  )
                : [];
          recipients.set(subject, { kind, subject, title, roles });
        }
        const total = response.data?.meta?.count;
        if (typeof total === 'number' ? recipients.size >= total : rows.length < pageSize) break;
        if (recipients.size === previousCount) throw new Error('Не удалось получить полный список получателей.');
      }
      if (active) setResult({ kind, recipients: [...recipients.values()] });
    }
    load().catch((reason) => {
      if (active) setResult({ kind, error: getDocumentErrorText(reason, 'Не удалось загрузить получателей.') });
    });
    return () => {
      active = false;
    };
  }, [api, kind, retry]);

  return {
    recipients: result?.kind === kind ? result.recipients : undefined,
    error: result?.kind === kind ? result.error : undefined,
    retry: () => {
      setResult(undefined);
      setRetry((old) => old + 1);
    },
  };
}
