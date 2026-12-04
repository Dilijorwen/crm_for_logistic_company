/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getDocumentErrorText, type ProcessDocumentsApi } from '../../../entities/process-document';
import type { DocumentFolderDto, DocumentRequestScope } from '../../../../contracts/processDocuments';

export function usePermissionFolderTree(api: ProcessDocumentsApi, scope?: DocumentRequestScope, ownerRoot?: string) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [children, setChildren] = useState<Record<string, DocumentFolderDto[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const pending = useRef(new Set<string>());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const load = useCallback(
    async (id: string) => {
      if (!scope || pending.current.has(id)) return;
      pending.current.add(id);
      setErrors((previous) => {
        if (!previous[id]) return previous;
        const next = { ...previous };
        delete next[id];
        return next;
      });
      try {
        const result = await api.list(scope, id === ownerRoot ? null : id);
        if (mounted.current) setChildren((old) => ({ ...old, [id]: result.folders }));
      } catch (reason) {
        if (mounted.current)
          setErrors((old) => ({ ...old, [id]: getDocumentErrorText(reason, 'Не удалось открыть подпапки.') }));
      } finally {
        pending.current.delete(id);
      }
    },
    [scope, api, ownerRoot],
  );
  useEffect(() => {
    if (ownerRoot) load(ownerRoot);
  }, [ownerRoot, load]);
  function toggle(folder: DocumentFolderDto) {
    const id = String(folder.id);
    setExpanded((old) => ({ ...old, [id]: !old[id] }));
    if (!children[id] && !expanded[id]) load(id);
  }
  return { expanded, children, errors, toggle, reload: load };
}
