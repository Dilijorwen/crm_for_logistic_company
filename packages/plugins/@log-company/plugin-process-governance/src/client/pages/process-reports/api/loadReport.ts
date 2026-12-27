/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import type { ProcessReport } from '../../../../shared/processReports';
import { dateKey, previousPeriod, type Period } from '../model/reportData';

export async function loadReport(client: APIClient, period: Period, managers: string[], signal: AbortSignal) {
  const response = await client.request<{ data: ProcessReport }>({
    url: 'processReports:overview',
    method: 'get',
    signal,
    params: {
      start: dateKey(period[0]),
      end: dateKey(period[1]),
      previousStart: dateKey(previousPeriod(period)[0]),
      managerIds: managers.length ? managers.join(',') : undefined,
    },
  });
  const result = response.data?.data;
  if (!result || ![result.managers, result.groups, result.current, result.previous].every(Array.isArray)) {
    throw new Error('Не удалось прочитать данные отчёта.');
  }
  return result;
}
