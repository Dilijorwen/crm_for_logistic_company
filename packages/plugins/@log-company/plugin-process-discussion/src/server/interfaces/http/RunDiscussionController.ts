/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomUUID } from 'node:crypto';
import type { Next } from '@nocobase/actions';
import {
  MentionDenied,
  MentionConflict,
  NotificationUnavailable,
  parseMentions,
} from '../../application/DiscussionMentions';
import type { DiscussionMentionDelivery } from '../../infrastructure/nocobase/DiscussionMentionDelivery';
import { canRead } from '../../infrastructure/nocobase/DiscussionAccess';
import type { Plugin } from '@nocobase/server';
import {
  RunDiscussionAttachmentDenied,
  RunDiscussionAttachmentInUse,
  WriteRunDiscussionComment,
} from '../../application/WriteRunDiscussionComment';
import {
  RUN_COMMENTS_COLLECTION,
  RUN_COMMENT_REQUESTS,
  type NocoBaseRunDiscussion,
  type RunDiscussionContext,
} from '../../infrastructure/nocobase/NocoBaseRunDiscussion';

const RESOURCE = 'workspaceRunDiscussion';
const isId = (value: unknown) =>
  (typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value))) &&
  /^[1-9]\d{0,18}$/.test(String(value)) &&
  BigInt(String(value)) <= 9223372036854775807n;

export class RunDiscussionController {
  constructor(
    private readonly plugin: Plugin,
    private readonly discussion: NocoBaseRunDiscussion,
    private readonly write: WriteRunDiscussionComment,
    private readonly mentions: (ctx: RunDiscussionContext) => DiscussionMentionDelivery,
  ) {}

  register(): void {
    this.plugin.app.resourceManager.use(
      async (ctx, next) => {
        const resource = ctx.action?.resourceName?.split('.') ?? [];
        if (
          resource.includes(RUN_COMMENTS_COLLECTION) ||
          resource.includes(RUN_COMMENT_REQUESTS) ||
          resource.includes('transport_run_comment_attachments')
        ) {
          ctx.throw(403, 'Сообщения доступны в общем обсуждении.');
        }
        await next();
        if (ctx.action?.resourceName === 'myInAppMessages' && ctx.action.actionName === 'list') {
          const messages = ctx.body?.messages ?? ctx.body?.data?.messages;
          if (Array.isArray(messages) && messages.length) {
            await this.mentions(ctx as RunDiscussionContext).decorateInbox(messages);
          }
        }
      },
      { tag: 'workspace-run-discussion-storage', after: 'acl' },
    );
    this.plugin.app.resourceManager.define({
      name: RESOURCE,
      actions: {
        mentionOptions: this.mentionOptions,
        openMention: this.openMention,
        list: this.list,
        create: this.create,
        destroy: this.destroy,
      },
    });
    this.plugin.app.acl.allow(RESOURCE, ['list', 'create', 'destroy', 'mentionOptions', 'openMention'], 'loggedIn');
  }

  private readonly mentionOptions = async (ctx: RunDiscussionContext, next: Next) => {
    const { runId, query = '' } = ctx.action.params;
    if (!isId(runId) || typeof query !== 'string' || query.length > 100)
      return ctx.throw(400, 'Проверьте параметры поиска.');
    const anchor = String(runId);
    if (
      !canRead(await this.discussion.permissions(ctx, anchor, 'list'), 'text') ||
      !canRead(await this.discussion.permissions(ctx, anchor, 'create'), 'text')
    )
      return ctx.throw(403, 'Нет доступа к упоминаниям.');
    const { directory } = this.mentions(ctx);
    ctx.body = { options: await directory.search(anchor, query.trim()) };
    await next();
  };

  private readonly openMention = async (ctx: RunDiscussionContext, next: Next) => {
    const { runId, commentId, offset } = ctx.action.params;
    if (!isId(runId) || !isId(commentId) || !/^\d{1,5}$/.test(String(offset)))
      return ctx.throw(400, 'Проверьте параметры ссылки.');
    const { directory } = this.mentions(ctx);
    const url = await directory.open(String(runId), String(commentId), Number(offset));
    if (!url) return ctx.throw(404, 'Запись недоступна');
    ctx.body = { url };
    await next();
  };

  private readonly list = async (ctx: RunDiscussionContext, next: Next): Promise<void> => {
    const { runId, runIds, limit: rawLimit } = ctx.action.params;
    const limit = Number(rawLimit ?? 50);
    if (!isId(runId) || !Number.isInteger(limit) || limit < 1 || limit > 5000) {
      ctx.throw(400, 'Неверные параметры обсуждения.');
      return;
    }
    const ids = runIds === undefined ? [String(runId)] : typeof runIds === 'string' ? runIds.split(',') : [];
    if (ids[0] !== String(runId) || ids.length > 60 || !ids.every(isId) || new Set(ids).size !== ids.length) {
      ctx.throw(400, 'Неверный список ТС обсуждения.');
      return;
    }
    const source = ids.length === 1 ? ids[0] : ids;
    const permission = await this.discussion.permissions(ctx, source, 'list');
    if (!permission) {
      ctx.throw(403, 'Нет доступа к обсуждению процесса.');
      return;
    }
    const { includeProcess, focusId } = ctx.action.params;
    if (focusId !== undefined && !isId(focusId)) return ctx.throw(400, 'Неверный номер сообщения.');
    const result = await this.discussion.list(
      source,
      permission,
      limit,
      includeProcess === true || includeProcess === 'true',
      focusId ? String(focusId) : undefined,
    );
    const canDestroy = Boolean(await this.discussion.permissions(ctx, source, 'destroy'));
    const delivery = this.mentions(ctx);
    const rows = await delivery.directory.present(result.data, String(runId));
    const unread = await delivery.unread(
      rows.filter((row) => row.text || row.attachment?.length || row.links?.length).map((row) => String(row.id)),
    );
    ctx.body = {
      rows: rows.map((row) => ({ ...row, canDestroy, notificationId: unread.get(String(row.id)) })),
      ...result.meta,
    };
    await next();
  };

  private readonly destroy = async (ctx: RunDiscussionContext, next: Next): Promise<void> => {
    const { runId, filterByTk } = ctx.action.params;
    if (!isId(ctx.state?.currentUser?.id)) {
      ctx.throw(401, 'Требуется авторизация.');
      return;
    }
    if (!isId(runId) || !isId(filterByTk)) {
      ctx.throw(400, 'Укажите ТС и комментарий.');
      return;
    }
    if (
      !(await this.discussion.permissions(ctx, String(runId), 'list')) ||
      !(await this.discussion.permissions(ctx, String(runId), 'destroy'))
    ) {
      ctx.throw(403, 'Недостаточно прав для удаления комментария.');
      return;
    }
    if (!(await this.discussion.remove(String(runId), String(filterByTk)))) {
      ctx.throw(404, 'Комментарий не найден в обсуждении процесса.');
      return;
    }
    ctx.body = { deleted: true };
    await next();
  };

  private readonly create = async (ctx: RunDiscussionContext, next: Next): Promise<void> => {
    const actorId = ctx.state?.currentUser?.id;
    const { runId, text, attachmentIds = [], mentions, requestId } = ctx.action.params.values ?? {};
    if (!isId(actorId)) {
      ctx.throw(401, 'Требуется авторизация.');
      return;
    }
    if (
      !isId(runId) ||
      typeof text !== 'string' ||
      text.length > 10000 ||
      !Array.isArray(attachmentIds) ||
      attachmentIds.length > 20 ||
      !attachmentIds.every(isId) ||
      (!text.trim() && !attachmentIds.length)
    ) {
      ctx.throw(400, 'Проверьте текст сообщения и вложения.');
      return;
    }
    const permission = await this.discussion.permissions(ctx, String(runId), 'create');
    const { fields, whitelist, blacklist } = permission?.params ?? {};
    const allowed = (field: string) =>
      (!fields || fields.includes(field)) && (!whitelist || whitelist.includes(field)) && !blacklist?.includes(field);
    if (!permission || (text.trim() && !allowed('text')) || (attachmentIds.length && !allowed('attachment'))) {
      ctx.throw(403, 'Нет прав отправлять сообщения в обсуждение процесса.');
      return;
    }
    // Older clients send neither mentions nor a retry key for plain messages.
    const key = mentions === undefined && requestId === undefined ? randomUUID() : requestId;
    const submission = parseMentions(text.trim(), mentions, key);
    if (!submission) return ctx.throw(400, 'Проверьте упоминания в сообщении.');
    if (submission.mentions.length && !canRead(await this.discussion.permissions(ctx, String(runId), 'list'), 'text'))
      return ctx.throw(403, 'Нет доступа к упоминаниям.');
    try {
      await this.write.execute(
        {
          submission,
          runId: String(runId),
          actorId: String(actorId),
          text: text.trim(),
          attachmentIds: [...new Set<string>(attachmentIds.map(String))],
        },
        this.mentions(ctx),
      );
    } catch (error) {
      if (error instanceof MentionDenied) return ctx.throw(403, 'Упоминание недоступно. Выберите запись заново.');
      if (error instanceof MentionConflict) return ctx.throw(409, 'Этот запрос уже использован. Обновите обсуждение.');
      if (error instanceof NotificationUnavailable)
        return ctx.throw(503, 'Уведомления временно недоступны. Повторите отправку.');
      if (error instanceof RunDiscussionAttachmentInUse)
        return ctx.throw(409, 'Файл уже прикреплён к записи. Уберите его из черновика перед отправкой.', {
          code: 'ATTACHMENT_IN_USE',
        });
      if (!(error instanceof RunDiscussionAttachmentDenied)) throw error;
      ctx.throw(403, 'Выберите доступное вложение и повторите отправку.');
      return;
    }
    ctx.body = { created: true };
    await next();
  };
}
