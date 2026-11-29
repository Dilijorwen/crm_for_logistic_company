/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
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
  return (error as { response?: { status?: number; data?: { errors?: Array<{ message?: unknown }> } } } | null)
    ?.response;
}

export function isWorkspaceDeletionConflict(error: unknown): boolean {
  return errorResponse(error)?.status === 409;
}

export function workspaceDeletionError(error: unknown, fallback: string): string {
  if (isWorkspaceDeletionConflict(error)) return 'Данные изменились. Проверьте удаление ещё раз.';
  const detail = errorResponse(error)?.data?.errors?.[0]?.message;
  return typeof detail === 'string' && detail ? detail : fallback;
}
