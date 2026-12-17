/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { SHARED_DOCUMENTS_CONFLICT } from '../../../../shared/workspaceDeletion';
import type {
  WorkspaceDeletionAvailability,
  WorkspaceDeletionInput,
  WorkspaceDeletionPreview,
} from '../../../../shared/workspaceDeletion';

type DeletionClient = Pick<APIClient, 'request'>;

export async function loadDeletionAvailability(client: DeletionClient, selection: WorkspaceDeletionInput) {
  const { data } = await client.request<{ data: WorkspaceDeletionAvailability }>({
    method: 'post',
    url: 'logisticsWorkspace:deletionAvailability',
    data: selection,
    skipNotify: true,
  });
  return data.data;
}

export async function previewWorkspaceDeletion(client: DeletionClient, selection: WorkspaceDeletionInput) {
  const { data } = await client.request<{ data: WorkspaceDeletionPreview }>({
    method: 'post',
    url: 'logisticsWorkspace:previewDeletion',
    data: selection,
    skipNotify: true,
  });
  return data.data;
}

export async function deleteWorkspaceSelection(
  client: DeletionClient,
  selection: WorkspaceDeletionInput,
  expectedRevision: string,
): Promise<void> {
  await client.request({
    method: 'post',
    url: 'logisticsWorkspace:destroySelection',
    data: { ...selection, expectedRevision },
    skipNotify: true,
  });
}

function errorResponse(error: unknown) {
  return (
    error as { response?: { status?: number; data?: { errors?: Array<{ code?: unknown; message?: unknown }> } } } | null
  )?.response;
}

export function isWorkspaceDeletionConflict(error: unknown): boolean {
  return errorResponse(error)?.status === 409;
}

export function workspaceDeletionError(error: unknown, fallback: string): string {
  const detail = errorResponse(error)?.data?.errors?.[0];
  if (isWorkspaceDeletionConflict(error)) {
    return detail?.code === SHARED_DOCUMENTS_CONFLICT.code
      ? SHARED_DOCUMENTS_CONFLICT.message
      : 'Данные изменились. Проверьте удаление ещё раз.';
  }
  return typeof detail?.message === 'string' && detail.message ? detail.message : fallback;
}
