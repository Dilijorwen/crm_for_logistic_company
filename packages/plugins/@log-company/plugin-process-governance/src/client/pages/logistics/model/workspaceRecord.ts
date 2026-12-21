/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { recordId, type WorkspaceRecordIds } from '../../../shared/lib';

export { isWorkspaceContext as isLogisticsWorkspaceContext } from '../../../shared/lib';
export type LogisticsWorkspaceRecordIds = WorkspaceRecordIds;

/** Parses the stable `runId:shipmentId` key produced by the SQL read model. */
export function logisticsWorkspaceRecordIds(record: unknown): LogisticsWorkspaceRecordIds | null {
  const id = recordId(record);
  if (typeof id !== 'string' || !id) {
    return null;
  }
  const [runId, shipmentId, ...unexpected] = id.split(':');
  if (!/^[1-9]\d*$/.test(runId || '') || !/^\d+$/.test(shipmentId || '') || unexpected.length) {
    return null;
  }
  return { runId, shipmentId: shipmentId === '0' ? null : shipmentId };
}
