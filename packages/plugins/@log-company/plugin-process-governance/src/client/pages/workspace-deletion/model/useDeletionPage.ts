/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useState } from 'react';
import type { DeletionPage } from '../api/WorkspaceDeletionApi';

export function useDeletionPage<T>(load: ((page: number) => Promise<DeletionPage<T>>) | undefined) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ page: number; data?: DeletionPage<T>; error?: true }>();
  useEffect(() => {
    if (!load) return;
    let active = true;
    setResult(undefined);
    load(page)
      .then((data) => {
        if (active) setResult({ page, data });
      })
      .catch(() => {
        if (active) setResult({ page, error: true });
      });
    return () => {
      active = false;
    };
  }, [load, page, retry]);
  const current = result?.page === page ? result : undefined;
  return { page, setPage, current, reload: () => setRetry((value) => value + 1) };
}
