/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { DiscardPendingDiscussionAttachment } from '../../../application/DiscardPendingDiscussionAttachment';
import { DiscussionAttachmentsController } from '../DiscussionAttachmentsController';

it('возвращает код занятого вложения и оставляет исходный файл у сообщения', async () => {
  type Action = (context: Context, next: Next) => Promise<void>;
  const define = vi.fn<[resource: { actions: { discard: Action } }], void>();
  const plugin = { app: { resourceManager: { define }, acl: { allow: vi.fn() } } };
  const deleteById = vi.fn();
  const discard = new DiscardPendingDiscussionAttachment({
    withTransaction: (work) => work({}),
    findById: async () => ({ id: '77', createdById: '7', purpose: 'process-discussion' }),
    isReferenced: async () => true,
    deleteById,
  });
  new DiscussionAttachmentsController(plugin as unknown as Plugin, discard, { error: vi.fn() }).register();
  const context = {
    state: { currentUser: { id: '7' } },
    action: { params: { values: { attachmentId: '77' } } },
    throw(status: number, message: string, details?: { code: string }) {
      throw Object.assign(new Error(message), { status, ...details });
    },
  } as unknown as Context;
  await expect(define.mock.calls[0][0].actions.discard(context, vi.fn())).rejects.toMatchObject({
    status: 409,
    code: 'ATTACHMENT_IN_USE',
  });
  expect(deleteById).not.toHaveBeenCalled();
});
