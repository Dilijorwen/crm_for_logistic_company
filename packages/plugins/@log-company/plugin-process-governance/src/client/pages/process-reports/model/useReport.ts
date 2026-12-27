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
import type { ProcessReport, ReportManager } from '../../../../shared/processReports';
import { loadReport } from '../api/loadReport';
import type { Period } from './reportData';

interface Query {
  period: Period;
  managers: string[];
}

interface ReportState {
  choices: ReportManager[];
  query?: Query;
  result?: ProcessReport;
  error?: 'forbidden' | 'failed';
}

export function useReport(query: Query) {
  const client = useAPIClient();
  const [state, setState] = useState<ReportState>({ choices: [] });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setState((previous) => ({ choices: previous.choices }));
    loadReport(client, query.period, query.managers, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setState({ query, choices: result.managers, result });
      })
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        const status = (error as { response?: { status?: number } })?.response?.status;
        const forbidden = status === 403 || status === 401;
        setState((previous) => ({
          query,
          choices: forbidden ? [] : previous.choices,
          error: forbidden ? 'forbidden' : 'failed',
        }));
      });
    return () => request.abort();
  }, [client, query, version]);
  return {
    choices: state.choices,
    result: state.query === query ? state.result : undefined,
    error: state.query === query ? state.error : undefined,
    reload: () => setVersion((v) => v + 1),
  };
}
