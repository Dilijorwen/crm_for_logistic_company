/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type ProtectedPreview =
  | { kind: 'pages'; pages: string[]; limited: boolean }
  | { kind: 'text'; text: string; limited?: boolean }
  | { kind: 'table'; sheets: { name: string; rows: string[][]; limited: boolean }[] }
  | { kind: 'unsupported' };
