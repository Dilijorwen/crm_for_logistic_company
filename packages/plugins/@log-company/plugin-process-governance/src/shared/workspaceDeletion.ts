/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const WORKSPACE_DELETION_LIMIT = 200;
export const SHARED_DOCUMENTS_CONFLICT = {
  code: 'OWNER_HAS_SHARED_DOCUMENTS',
  message:
    'У выбранных записей есть файлы в сетевой папке. Сохраните нужные файлы и удалите их через блок «Документы» перед удалением записей.',
} as const;

export interface WorkspaceDeletionInput {
  processNumbers?: string[];
  runIds: string[];
  shipmentIds: string[];
}

export type WorkspaceDeletionBlockReason =
  | 'notFound'
  | 'forbidden'
  | 'linkedRunForbidden'
  | 'processForbidden'
  | 'partialProcess'
  | 'tooLarge';

export interface WorkspaceDeletionAvailability {
  processes?: Record<string, WorkspaceDeletionBlockReason | null>;
  processSizes?: Record<string, { runs: number; shipments: number }>;
  runs: Record<string, WorkspaceDeletionBlockReason | null>;
  shipments: Record<string, WorkspaceDeletionBlockReason | null>;
}

export interface WorkspaceDeletionRecord {
  id: string;
  number: string;
  processNumber?: string;
}

export interface WorkspaceDeletionPreview {
  processNumbers?: string[];
  runs: WorkspaceDeletionRecord[];
  shipments: WorkspaceDeletionRecord[];
  standaloneShipments: WorkspaceDeletionRecord[];
  affectedRuns: WorkspaceDeletionRecord[];
  emptiedRuns: WorkspaceDeletionRecord[];
  revision: string;
}
