/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ColumnSettings } from '../../shared/contracts';
import { restoreColumnSettings } from '../domain/RestoreColumnSettings';
import type { AuthorizedTable, PreferenceOwner } from './ports';

export function preferenceTarget(table: AuthorizedTable, userId: string) {
  const { instanceKey, instanceRootUid, tableUid, columns, existingColumnUids } = table;
  const owner: PreferenceOwner = { userId, instanceKey, instanceRootUid, tableUid };
  const resizableColumnUids = table.resizableColumnUids ?? columns.map((column) => column.uid);
  return {
    owner,
    resizableColumnUids,
    restore: (submitted: ColumnSettings, current: ColumnSettings | null) =>
      restoreColumnSettings(submitted, current, columns, existingColumnUids, resizableColumnUids),
  };
}
