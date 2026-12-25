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
import type { ForwardToProcess, ChatSelection } from '../../application/ForwardToProcess';
import { id, token } from './DiscussionForwardController';

const RESOURCE = 'processForwards';
function selection(values: Record<string, unknown>): ChatSelection | undefined {
  const { chatId, items } = values;
  if (!id(chatId)) return;
  if (items === undefined) {
    const { messageIds } = values;
    if (!validIds(messageIds, 50)) return;
    return { chatId, messageIds };
  }
  if (values.messageIds !== undefined || !Array.isArray(items) || !items.length || items.length > 50) return;
  const selected: NonNullable<ChatSelection['items']> = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') return;
    const { messageId, attachmentIds, textOnly } = item;
    if (
      !id(messageId) ||
      (textOnly !== undefined && textOnly !== true) ||
      (attachmentIds !== undefined && (textOnly || !validIds(attachmentIds, 10)))
    )
      return;
    selected.push({ messageId, ...(attachmentIds && { attachmentIds }), ...(textOnly && { textOnly: true }) });
  }
  const messageIds = selected.map((item) => item.messageId);
  if (!validIds(messageIds, 50)) return;
  return { chatId, items: selected, messageIds };
}
function validIds(ids: unknown, max: number): ids is string[] {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= max && ids.every(id) && new Set(ids).size === ids.length;
}

export class ProcessForwardController<T> {
  constructor(
    private readonly plugin: Plugin,
    private readonly service: (ctx: Context) => ForwardToProcess<T> | undefined,
  ) {}

  register() {
    const { resourceManager, acl } = this.plugin.app;
    resourceManager.define({
      name: RESOURCE,
      actions: { destinations: this.destinations, preview: this.preview, send: this.send },
    });
    acl.allow(RESOURCE, ['destinations', 'preview', 'send'], 'loggedIn');
  }

  private readonly destinations = async (ctx: Context, next: Next) => {
    const { query = '', content = 'text' } = ctx.action.params;
    if (content !== 'text' && content !== 'files' && content !== 'both')
      return ctx.throw(400, 'Проверьте тип сообщения.');
    if (query !== '' && (!id(query) || Number(query) > 2147483647)) return ctx.throw(400, 'Проверьте номер процесса.');
    const service = this.service(ctx);
    if (!service) return ctx.throw(403, 'Пересылка недоступна.');
    ctx.set('Cache-Control', 'no-store');
    ctx.body = { items: await service.options(query ? Number(query) : undefined, content) };
    await next();
  };

  private readonly preview = async (ctx: Context, next: Next) => {
    if (ctx.method !== 'POST') return ctx.throw(405, 'Используйте POST.');
    const source = selection(ctx.action.params.values ?? ctx.request.body ?? {});
    if (!source) return ctx.throw(400, 'Выберите от 1 до 50 сообщений.');
    const preview = await this.service(ctx)?.preview(source);
    if (!preview) return ctx.throw(403, 'Выбранные сообщения или файлы недоступны.');
    ctx.set('Cache-Control', 'no-store');
    ctx.body = preview;
    await next();
  };

  private readonly send = async (ctx: Context, next: Next) => {
    if (ctx.method !== 'POST') return ctx.throw(405, 'Используйте POST.');
    const values = ctx.action.params.values ?? ctx.request.body ?? {};
    const source = selection(values);
    const { runId, processNumber, requestId, version } = values;
    if (
      !source ||
      !id(runId) ||
      !Number.isInteger(processNumber) ||
      processNumber < 1 ||
      processNumber > 2147483647 ||
      !token(requestId, 32) ||
      !token(version, 64)
    )
      return ctx.throw(400, 'Проверьте сообщения и процесс.');
    let result;
    try {
      result = await this.service(ctx)?.send({ ...source, runId, processNumber, version, requestId });
    } catch {
      this.plugin.app.logger.warn('Не удалось завершить пересылку в процесс.');
      return ctx.throw(503, 'Не удалось переслать сообщения и файлы. Повторите отправку.');
    }
    if (result === 'changed' || result === 'conflict')
      return ctx.throw(409, 'Сообщения или процесс изменились. Проверьте пересылку заново.');
    if (result === 'unavailable') return ctx.throw(503, 'Уведомления временно недоступны. Повторите отправку.');
    if (result !== 'ok') return ctx.throw(403, 'Нет доступа к сообщению или обсуждению процесса.');
    ctx.body = { sent: true };
    await next();
  };
}
