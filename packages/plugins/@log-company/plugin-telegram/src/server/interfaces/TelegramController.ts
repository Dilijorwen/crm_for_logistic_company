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
import type { TelegramBotIdentity, TelegramLinks } from '../application/TelegramLinks';
import { TelegramLinkError } from '../domain/TelegramLink';
import { LINK_COLLECTION } from '../infrastructure/NocoBaseLinkRepository';
import { DELIVERY_COLLECTION } from '../infrastructure/NocoBaseNotificationQueue';
import { CHAT_DELIVERIES, CHAT_REPLIES } from '../infrastructure/NocoBaseChatQueue';

const RESOURCE = 'myTelegram';
const ACTIONS = ['status', 'issue', 'cancel', 'disconnect'] as const;
const ERRORS = {
  missing: [404, 'Профиль не найден'],
  linked: [409, 'Telegram уже подключён'],
  unavailable: [503, 'Подключение Telegram временно недоступно'],
} as const;

export class TelegramController {
  constructor(
    private readonly plugin: Plugin,
    private readonly links: TelegramLinks,
    private readonly bot: () => TelegramBotIdentity | undefined,
  ) {}

  register(): void {
    const { app } = this.plugin;
    app.resourceManager.define({
      name: RESOURCE,
      actions: Object.fromEntries(
        ACTIONS.map((action) => [action, (ctx: Context, next: Next) => this.handle(ctx, next, action)]),
      ),
    });
    app.acl.allow(RESOURCE, [...ACTIONS], 'loggedIn');
    app.resourceManager.use(
      async (ctx, next) => {
        const resource = ctx.action?.resourceName;
        if (
          resource === LINK_COLLECTION ||
          resource === DELIVERY_COLLECTION ||
          resource === CHAT_DELIVERIES ||
          resource === CHAT_REPLIES ||
          (resource === RESOURCE &&
            (ctx.method !== 'POST' || !ACTIONS.some((action) => action === ctx.action?.actionName)))
        ) {
          ctx.throw(403, 'Прямой доступ к привязкам Telegram запрещён');
        }
        await next();
      },
      { tag: 'log-company.telegram-private', after: 'auth', before: 'acl' },
    );
  }

  private async handle(ctx: Context, next: Next, action: (typeof ACTIONS)[number]): Promise<void> {
    const id: unknown = ctx.state.currentUser?.id;
    if ((typeof id !== 'string' && typeof id !== 'number') || !/^[1-9]\d{0,18}$/.test(String(id))) {
      ctx.throw(401, 'Требуется вход в систему');
    }
    const { values, filterByTk } = ctx.action.params;
    if (
      filterByTk != null ||
      (values != null && (typeof values !== 'object' || Array.isArray(values) || Object.keys(values).length))
    ) {
      ctx.throw(400, 'Действие не принимает параметров');
    }
    ctx.set('Cache-Control', 'no-store');
    const userId = String(id);
    try {
      if (action === 'issue') {
        ctx.body = await this.links.issue(userId, this.bot());
      } else {
        if (action === 'cancel') await this.links.cancel(userId);
        if (action === 'disconnect') await this.links.disconnect(userId);
        ctx.body = await this.links.status(userId, this.bot());
      }
    } catch (error) {
      if (error instanceof TelegramLinkError) {
        const [status, message] = ERRORS[error.code];
        ctx.throw(status, message);
      }
      this.plugin.app.logger.error('Не удалось обработать привязку Telegram', {
        action,
        requestId: ctx.state.requestId,
      });
      ctx.throw(500, 'Не удалось обработать привязку Telegram');
    }
    await next();
  }
}
