/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export function documentRoles(state?: { currentRole?: unknown; currentRoles?: readonly unknown[] }): string[] {
  const active = state?.currentRole;
  if (active && active !== '__union__' && active !== 'union') return [String(active)];
  return [...new Set((state?.currentRoles ?? []).map(String))].sort();
}
