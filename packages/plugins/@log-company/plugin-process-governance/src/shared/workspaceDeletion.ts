/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const WORKSPACE_DELETION_LIMIT = 200;

export interface WorkspaceDeletionInput {
  runIds: string[];
  shipmentIds: string[];
}

export type WorkspaceDeletionBlockReason = 'notFound' | 'forbidden' | 'linkedRunForbidden';

export interface WorkspaceDeletionAvailability {
  runs: Record<string, WorkspaceDeletionBlockReason | null>;
  shipments: Record<string, WorkspaceDeletionBlockReason | null>;
}

export interface WorkspaceDeletionRecord {
  id: string;
  number: string;
}

export interface WorkspaceDeletionPreview {
  runs: WorkspaceDeletionRecord[];
  shipments: WorkspaceDeletionRecord[];
  standaloneShipments: WorkspaceDeletionRecord[];
  affectedRuns: WorkspaceDeletionRecord[];
  emptiedRuns: WorkspaceDeletionRecord[];
  revision: string;
}
