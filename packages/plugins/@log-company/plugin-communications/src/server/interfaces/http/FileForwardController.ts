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
import { fileResponseHeaders } from '@log-company/plugin-file-storage';
import {
  maximumSelection,
  maximumFiles,
  type ForwardPart,
  type ForwardFiles,
  type FileSource,
} from '../../application/ForwardFiles';
import { id, token, selection } from './DiscussionForwardController';

const resource = 'fileForwards';
function parseSource(value: unknown): FileSource | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as Record<string, unknown>;
  const { kind, id: file, ownerId, companyId } = row;
  if (!id(file) || 'draftToken' in row) return;
  if (kind === 'document') return { kind, id: file, ownerId: file };
  if (kind === 'contracts' || kind === 'permit_documents' || kind === 'our_companies') {
    if (!id(ownerId) || (companyId !== undefined && (!id(companyId) || kind === 'our_companies'))) return;
    return { kind, id: file, ownerId, ...(id(companyId) && { companyId }) };
  }
  return selection(row);
}
function parsePart(value: unknown, batch: boolean): ForwardPart | undefined {
  if (!value || typeof value !== 'object') return;
  const row = value as Record<string, unknown>;
  const source = parseSource(row.source);
  const { files, textVersion } = row;
  if (
    !source ||
    !Array.isArray(files) ||
    files.length > maximumFiles ||
    (textVersion !== undefined && !token(textVersion, 64)) ||
    (!files.length && (!batch || !textVersion))
  )
    return;
  const checked: ForwardPart['files'] = [];
  for (const entry of files) {
    if (!id(entry?.id) || !token(entry?.version, 64)) return;
    checked.push({ id: entry.id, version: entry.version });
  }
  return { source, files: checked, ...(typeof textVersion === 'string' && { textVersion }) };
}

type Message = { id: string; chatId: string; deletedAt?: string | null; links?: object[] };

export class FileForwardController<T> {
  constructor(
    private readonly plugin: Plugin,
    private readonly service: (ctx: Context) => ForwardFiles<T> | undefined,
  ) {}
  register() {
    const { resourceManager, acl } = this.plugin.app;
    resourceManager.define({
      name: resource,
      actions: { preview: this.preview, previewBatch: this.previewBatch, send: this.send, open: this.open },
    });
    acl.allow(resource, ['preview', 'previewBatch', 'send', 'open'], 'loggedIn');
    resourceManager.use(
      async (ctx, next) => {
        if (!ctx.action) return next();
        const process = ctx.action.resourceName === 'workspaceRunDiscussion';
        if (!process && ctx.action?.resourceName !== 'chatMessages') return next();
        if (ctx.action.actionName === 'forward') {
          const service = this.service(ctx as Context);
          if (service) ctx.state.canForwardChatLinks = service.canForward.bind(service);
        }
        await next();
        if (ctx.action.actionName !== 'list') return;
        const items: Message[] = process
          ? ctx.body?.rows ?? ctx.body?.data?.rows ?? ctx.body?.data
          : ctx.body?.items ?? ctx.body?.data?.items;
        if (!Array.isArray(items)) return;
        const marked = items.filter((item) => item.links?.length && !item.deletedAt);
        if (!marked.length) return;
        ctx.set('Cache-Control', 'private, no-store');
        try {
          const details = await this.service(ctx as Context)?.details(
            process ? undefined : marked[0].chatId,
            marked.map((item) => String(item.id)),
          );
          for (const item of marked)
            item.links = item.links?.map((_, position) => details?.get(String(item.id))?.get(position) ?? {});
        } catch {
          this.plugin.app.logger.warn('Не удалось проверить доступ к ссылкам на файлы.');
        }
      },
      { tag: 'log-company-file-links', after: 'acl' },
    );
  }

  private readonly preview = async (ctx: Context, next: Next) => {
    ctx.set('Cache-Control', 'private, no-store');
    const source = parseSource(ctx.action.params);
    if (!source) return ctx.throw(400, 'Проверьте источник файла.');
    const result = await this.service(ctx)
      ?.preview(source)
      .catch(() => {
        this.plugin.app.logger.warn('Не удалось проверить доступ к исходному файлу.');
        return ctx.throw(503, 'Не удалось проверить доступ к файлу.');
      });
    if (!result) return ctx.throw(403, 'Файл недоступен.');
    ctx.body = result;
    await next();
  };
  private readonly previewBatch = async (ctx: Context, next: Next) => {
    if (ctx.method !== 'POST') return ctx.throw(405, 'Используйте POST.');
    ctx.set('Cache-Control', 'private, no-store');
    const { sources } = ctx.action.params.values ?? ctx.request.body ?? {};
    if (!Array.isArray(sources) || !sources.length || sources.length > maximumSelection)
      return ctx.throw(400, 'Проверьте выбор сообщений.');
    const checked = [];
    for (const item of sources) {
      const source = item && typeof item === 'object' && !('draftToken' in item) ? selection(item) : undefined;
      if (!source) return ctx.throw(400, 'Проверьте источник сообщения.');
      checked.push(source);
    }
    const previews = await this.service(ctx)
      ?.previewBatch(checked)
      .catch(() => {
        this.plugin.app.logger.warn('Не удалось проверить сообщения для пересылки.');
        return ctx.throw(503, 'Не удалось проверить сообщения.');
      });
    if (!previews) return ctx.throw(403, 'Одно из сообщений недоступно.');
    ctx.body = { items: previews };
    await next();
  };

  private readonly send = async (ctx: Context, next: Next) => {
    if (ctx.method !== 'POST') return ctx.throw(405, 'Используйте POST.');
    const body = ctx.action.params.values ?? ctx.request.body ?? {};
    const { chatId, requestId, items } = body;
    const batch = items !== undefined;
    if (
      !id(chatId) ||
      !token(requestId, 32) ||
      (batch &&
        (!Array.isArray(items) ||
          !items.length ||
          items.length > maximumSelection ||
          body.source !== undefined ||
          body.files !== undefined ||
          body.textVersion !== undefined))
    )
      return ctx.throw(400, 'Проверьте выбранные сообщения.');
    const parts: ForwardPart[] = [];
    for (const item of batch ? items : [body]) {
      const part = parsePart(item, batch);
      if (!part) return ctx.throw(400, 'Проверьте состав сообщения.');
      parts.push(part);
    }
    const service = this.service(ctx);
    if (!service) return ctx.throw(403, 'Пересылка недоступна.');
    const result = await (batch
      ? service.sendBatch(chatId, requestId, parts)
      : service.send({ ...parts[0], chatId, requestId })
    ).catch(() => {
      this.plugin.app.logger.warn('Не удалось переслать сообщение в чат.');
      return ctx.throw(503, 'Не удалось переслать сообщение. Повторите попытку.');
    });
    if (result === 'changed' || result === 'conflict')
      return ctx.throw(409, 'Состав сообщения изменился. Откройте пересылку заново.');
    if (result === 'invalid') return ctx.throw(400, 'Проверьте состав сообщения.');
    if (result !== 'ok') return ctx.throw(403, 'Проверьте доступ к чату и выбранным сообщениям.');
    ctx.body = { sent: true };
    await next();
  };

  private readonly open = async (ctx: Context, next: Next) => {
    const { chatId, messageId, position, mode, kind } = ctx.action.params;
    if (
      (kind === 'process' ? chatId !== undefined : kind !== undefined || !id(chatId)) ||
      !id(messageId) ||
      typeof position !== 'string' ||
      !/^\d$/.test(position) ||
      !['download', 'preview'].includes(mode)
    )
      return ctx.throw(400, 'Проверьте ссылку.');
    ctx.set('Cache-Control', 'private, no-store');
    const result = await this.service(ctx)
      ?.get(chatId, messageId, Number(position), mode === 'download')
      .catch(() => {
        this.plugin.app.logger.warn('Файл по ссылке недоступен.');
        return undefined;
      });
    if (!result) return ctx.throw(404, 'Файл недоступен.');
    if (result.file) {
      const headers = fileResponseHeaders({ fileName: result.file.filename, mimeType: 'application/octet-stream' });
      for (const [name, value] of Object.entries(headers)) ctx.set(name, value);
      ctx.body = result.file.content;
    } else ctx.body = result.preview;
    await next();
  };
}
