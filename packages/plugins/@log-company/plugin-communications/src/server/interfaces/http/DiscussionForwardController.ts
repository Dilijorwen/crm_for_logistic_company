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
import type { ForwardDiscussion, Selection } from '../../application/ForwardDiscussion';

const RESOURCE = 'discussionForwards';
export const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
export const token = (value: unknown, size: number): value is string =>
  typeof value === 'string' && value.length === size && /^[a-f0-9]+$/.test(value);

export function selection(values: Record<string, unknown>): Selection | undefined {
  const { kind, id: sourceId, ownerId } = values;
  if ((kind === 'run' || kind === 'shipment' || kind === 'process') && id(sourceId) && id(ownerId))
    return { kind, id: sourceId, ownerId };
}

type Message = {
  id: string;
  chatId: string;
  discussion?: { label?: string; author?: string };
  deletedAt?: string | null;
};

export class DiscussionForwardController<T> {
  constructor(
    private readonly plugin: Plugin,
    private readonly service: (ctx: Context) => ForwardDiscussion<T> | undefined,
  ) {}

  register() {
    const { resourceManager, acl } = this.plugin.app;
    resourceManager.define({ name: RESOURCE, actions: { preview: this.preview, send: this.send, open: this.open } });
    acl.allow(RESOURCE, ['preview', 'send', 'open'], 'loggedIn');
    resourceManager.use(
      async (ctx, next) => {
        await next();
        if (ctx.action?.resourceName !== 'chatMessages' || ctx.action.actionName !== 'list') return;
        const items: Message[] = ctx.body?.items ?? ctx.body?.data?.items;
        if (!Array.isArray(items)) return;
        const marked = items.filter((item) => item.discussion && !item.deletedAt);
        if (!marked.length) return;
        const { chatId } = marked[0];
        const service = this.service(ctx as Context);
        if (!service) return;
        try {
          const details = await service.details(
            chatId,
            marked.map((item) => item.id),
          );
          for (const item of marked) item.discussion = details.get(item.id) ?? {};
        } catch {
          // A temporary source failure must not take the entire chat history offline.
          this.plugin.app.logger.warn('Не удалось проверить доступ к исходным обсуждениям.');
        }
      },
      { tag: 'log-company-discussion-origins', after: 'acl' },
    );
  }

  private readonly preview = async (ctx: Context, next: Next) => {
    const source = selection(ctx.action.params);
    if (!source) return ctx.throw(400, 'Проверьте источник сообщения.');
    const preview = await this.service(ctx)?.preview(source);
    if (!preview) return ctx.throw(403, 'Текст сообщения недоступен.');
    if (preview.text.length > 10000) return ctx.throw(400, 'Текст длиннее 10 000 символов. Пересылка невозможна.');
    ctx.body = preview;
    await next();
  };

  private readonly send = async (ctx: Context, next: Next) => {
    if (ctx.method !== 'POST') return ctx.throw(405, 'Используйте POST.');
    const values = ctx.action.params.values ?? ctx.request.body ?? {};
    const source = selection(values);
    const { chatId, version, requestId } = values;
    if (!source || !id(chatId) || !token(version, 64) || !token(requestId, 32))
      return ctx.throw(400, 'Проверьте параметры пересылки.');
    const result = await this.service(ctx)?.send({ ...source, chatId, version, requestId });
    if (result === 'changed')
      return ctx.throw(409, 'Сообщение изменилось. Проверьте новый текст и подтвердите пересылку.');
    if (result === 'conflict') return ctx.throw(409, 'Параметры пересылки изменились. Откройте её заново.');
    if (result === 'invalid') return ctx.throw(400, 'Проверьте длину сообщения.');
    if (result !== 'ok') return ctx.throw(403, 'Сообщение или чат недоступны.');
    ctx.body = { sent: true };
    await next();
  };

  private readonly open = async (ctx: Context, next: Next) => {
    const { chatId, messageId } = ctx.action.params;
    if (!id(chatId) || !id(messageId)) return ctx.throw(400, 'Проверьте параметры ссылки.');
    const url = await this.service(ctx)?.open(chatId, messageId);
    if (!url) return ctx.throw(404, 'Исходное сообщение недоступно.');
    ctx.body = { url };
    await next();
  };
}
