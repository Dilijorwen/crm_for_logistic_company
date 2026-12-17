/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import type { WriteRunDiscussionComment } from '../../../application/WriteRunDiscussionComment';
import type {
  NocoBaseRunDiscussion,
  RunDiscussionContext,
} from '../../../infrastructure/nocobase/NocoBaseRunDiscussion';
import { RunDiscussionController } from '../RunDiscussionController';

type Create = (ctx: RunDiscussionContext, next: Next) => Promise<void>;

function setup(params: Record<string, string[]>) {
  const define = vi.fn<(resource: { actions: { create: Create } }) => void>();
  const plugin = { app: { resourceManager: { use: vi.fn(), define }, acl: { allow: vi.fn() } } };
  const write = { execute: vi.fn() };
  const discussion = { permissions: vi.fn(async () => ({ params })) };
  new RunDiscussionController(
    plugin as unknown as Plugin,
    discussion as unknown as NocoBaseRunDiscussion,
    write as unknown as WriteRunDiscussionComment,
  ).register();
  const { create } = define.mock.calls[0][0].actions;
  const submit = (text: string, attachmentIds: string[]) =>
    create(
      {
        action: { params: { values: { runId: '4', text, attachmentIds } } },
        state: { currentUser: { id: '1' } },
        throw(status: number) {
          throw Object.assign(new Error(), { status });
        },
      } as unknown as RunDiscussionContext,
      vi.fn<Next>(),
    );
  return { submit, write };
}

describe('RunDiscussionController', () => {
  it('проверяет независимые права на текст и вложения после нормализации ACL', async () => {
    const { submit, write } = setup({ whitelist: ['text'] });
    await expect(submit('Документ', ['2'])).rejects.toMatchObject({ status: 403 });
    expect(write.execute).not.toHaveBeenCalled();
    await submit('Сообщение', []);
    expect(write.execute).toHaveBeenCalledOnce();
    const files = setup({ whitelist: ['attachment'] });
    await expect(files.submit('Сообщение', [])).rejects.toMatchObject({ status: 403 });
    await files.submit('', ['3']);
    expect(files.write.execute).toHaveBeenCalledOnce();
  });

  it.each([{ fields: ['attachment'] }, { whitelist: [] }, { whitelist: ['text'], blacklist: ['text'] }])(
    'отклоняет текст, если хотя бы одно ограничение его исключает (%j)',
    async (params) => {
      const { submit, write } = setup(params);
      await expect(submit('Сообщение', [])).rejects.toMatchObject({ status: 403 });
      expect(write.execute).not.toHaveBeenCalled();
    },
  );
});
