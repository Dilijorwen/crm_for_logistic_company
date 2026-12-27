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
import {
  RunDiscussionAttachmentInUse,
  type WriteRunDiscussionComment,
} from '../../../application/WriteRunDiscussionComment';
import type {
  NocoBaseRunDiscussion,
  RunDiscussionContext,
} from '../../../infrastructure/nocobase/NocoBaseRunDiscussion';
import { DiscussionMentionDelivery } from '../../../infrastructure/nocobase/DiscussionMentionDelivery';
import { RunDiscussionController } from '../RunDiscussionController';

type Action = (ctx: RunDiscussionContext, next: Next) => Promise<void>;

function setup(params: Partial<Record<'fields' | 'whitelist' | 'blacklist', string[]>>) {
  const define = vi.fn<[resource: { actions: { create: Action; list: Action } }], void>();
  const use = vi.fn<[middleware: Action], void>();
  const plugin = { app: { resourceManager: { use, define }, acl: { allow: vi.fn() } } };
  const write = { execute: vi.fn() };
  const discussion = {
    permissions: vi.fn(async () => ({ params })),
    list: vi.fn(async () => ({ data: [], meta: {} })),
  };
  new RunDiscussionController(
    plugin as unknown as Plugin,
    discussion as unknown as NocoBaseRunDiscussion,
    write as unknown as WriteRunDiscussionComment,
    (ctx) =>
      new DiscussionMentionDelivery(plugin as unknown as Plugin, ctx, discussion as unknown as NocoBaseRunDiscussion),
  ).register();
  const { create, list } = define.mock.calls[0][0].actions;
  const read = (runIds: unknown, focusId?: string) =>
    list(
      {
        action: { params: { runId: '4', runIds, includeProcess: true, focusId } },
        throw(status: number) {
          throw Object.assign(new Error(), { status });
        },
      } as unknown as RunDiscussionContext,
      vi.fn(async () => undefined),
    );
  const submit = (text: string, attachmentIds: string[], extra: Record<string, unknown> = {}) =>
    create(
      {
        action: { params: { values: { runId: '4', text, attachmentIds, ...extra } } },
        state: { currentUser: { id: '1' } },
        throw(status: number, message: string, details?: { code: string }) {
          throw Object.assign(new Error(message), { status, ...details });
        },
      } as unknown as RunDiscussionContext,
      vi.fn(async () => undefined),
    );
  return { submit, write, read, discussion, middleware: use.mock.calls[0][0] };
}

describe('RunDiscussionController', () => {
  it('объясняет отказ изменённой отправки со старым вложением', async () => {
    const { submit, write } = setup({});
    write.execute.mockRejectedValueOnce(new RunDiscussionAttachmentInUse());
    await expect(submit('После правки', ['7'])).rejects.toMatchObject({ status: 409, code: 'ATTACHMENT_IN_USE' });
  });

  it('закрывает прямые и вложенные запросы к служебным ключам повторов', async () => {
    const { middleware } = setup({});
    const next = vi.fn(async () => undefined);
    for (const resourceName of ['transport_run_comment_requests', 'users.transport_run_comment_requests']) {
      const context = {
        action: { resourceName, actionName: 'list' },
        throw(status: number) {
          throw Object.assign(new Error(), { status });
        },
      } as unknown as RunDiscussionContext;
      await expect(middleware(context, next)).rejects.toMatchObject({ status: 403 });
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('проверяет доступ ко всем запрошенным ТС и читает обсуждение одним запросом', async () => {
    const { read, discussion } = setup({});
    await read('4,7');
    expect(discussion.permissions).toHaveBeenCalledWith(expect.anything(), ['4', '7'], 'list');
    expect(discussion.list).toHaveBeenCalledOnce();
    expect(discussion.list).toHaveBeenCalledWith(['4', '7'], expect.anything(), 50, true, undefined);
    await read('4,7', '77');
    expect(discussion.list).toHaveBeenLastCalledWith(['4', '7'], expect.anything(), 50, true, '77');
    await expect(read('4,7', '-1')).rejects.toMatchObject({ status: 400 });
  });

  it('отклоняет повторы, неверный первый номер, неверные и слишком длинные списки ТС', async () => {
    const { read, discussion } = setup({});
    for (const ids of ['4,4', '5,4', '4,0', '4,', ['4', '7'], Array.from({ length: 61 }, (_, i) => i + 4).join(',')]) {
      await expect(read(ids)).rejects.toMatchObject({ status: 400 });
    }
    expect(discussion.permissions).not.toHaveBeenCalled();
    expect(discussion.list).not.toHaveBeenCalled();
  });

  it('отклоняет подмену положения, пустые ссылки и лишние поля от клиента', async () => {
    const { submit, write } = setup({});
    const requestId = 'c388831f-a97d-4c86-bf6b-9212ff183dc3';
    const target = { type: 'user', id: '8', offset: 0 };
    await expect(submit('Текст', [], { mentions: [target], requestId })).rejects.toMatchObject({ status: 400 });
    await expect(submit('@', [], { mentions: [], requestId })).rejects.toMatchObject({ status: 400 });
    expect(write.execute).not.toHaveBeenCalled();
    await submit('@', [], { mentions: [{ ...target, label: 'Подмена' }], requestId });
    expect(write.execute.mock.calls[0][0].submission).toEqual({ mentions: [target], requestId });
  });

  it('создаёт ключ обычного сообщения для старых клиентов, принимает ключ повтора и игнорирует адресатов клиента', async () => {
    const { submit, write } = setup({});
    await submit('Сообщение', [], { recipients: ['5'] });
    const [input, delivery] = write.execute.mock.calls[0];
    expect(delivery).toBeInstanceOf(DiscussionMentionDelivery);
    expect(input).not.toHaveProperty('recipients');
    expect(input.submission).toEqual({ requestId: expect.any(String), mentions: [] });
    await submit('Сообщение', [], { requestId: input.submission.requestId });
    expect(write.execute.mock.calls[1][0]).toEqual(input);
    await expect(submit('Сообщение', [], { requestId: 'bad' })).rejects.toMatchObject({ status: 400 });
  });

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
