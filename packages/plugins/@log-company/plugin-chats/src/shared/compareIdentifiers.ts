/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// PostgreSQL orders decimal IDs numerically. They can exceed Number.MAX_SAFE_INTEGER.
export function compareIdentifiers(left: string, right: string): number {
  return left.length - right.length || left.localeCompare(right);
}
