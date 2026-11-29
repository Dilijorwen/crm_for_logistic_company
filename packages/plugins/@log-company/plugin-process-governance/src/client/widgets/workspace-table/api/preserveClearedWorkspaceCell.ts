/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { WORKSPACE_QUICK_EDIT_FIELDS } from '../../../../shared/workspace';

export function preserveClearedWorkspaceCell<T extends { url?: string; method?: string; data?: unknown }>(
  config: T,
): T {
  const { url, method, data } = config;
  if (url !== 'logistics_work_items:update' || method?.toLowerCase() !== 'post') return config;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return config;
  const entries = Object.entries(data as Record<string, unknown>);
  if (entries.length !== 1) return config;
  const [[field, value]] = entries;
  // The native date and select editors clear with undefined, which JSON would omit.
  return value === undefined && WORKSPACE_QUICK_EDIT_FIELDS.has(field)
    ? { ...config, data: { [field]: null } }
    : config;
}
