/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import type { HookAPI } from 'antd/es/modal/useModal';
import React from 'react';
import type { WorkspaceDeletionInput } from '../../../../shared/workspaceDeletion';
import { deleteWorkspaceSelection, previewWorkspaceDeletion } from '../api/workspaceDeletion';
import { WorkspaceDeletionEffects } from './WorkspaceDeletionEffects';

export async function confirmWorkspaceDeletion(
  client: Pick<APIClient, 'request'>,
  modal: Pick<HookAPI, 'confirm'>,
  selection: WorkspaceDeletionInput,
): Promise<boolean> {
  const preview = await previewWorkspaceDeletion(client, selection);
  let failure: { reason: unknown } | undefined;
  const confirmation = modal.confirm({
    title: 'Подтвердите удаление',
    content: <WorkspaceDeletionEffects preview={preview} />,
    okText: 'Удалить выбранное',
    cancelText: 'Вернуться к выбору',
    okButtonProps: { danger: true },
    autoFocusButton: 'cancel',
    maskClosable: false,
    async onOk() {
      confirmation.update({ keyboard: false, cancelButtonProps: { disabled: true } });
      try {
        await deleteWorkspaceSelection(client, selection, preview.revision);
      } catch (reason) {
        failure = { reason };
      }
    },
  });
  const confirmed = await confirmation;
  if (failure) throw failure.reason;
  return confirmed;
}
