/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Context } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import type { ArchiveDownloadRequest } from '../../../contracts/documentArchive';
import type { PreviewSource } from '../../application/PreviewDocument';
import { downloadIdentity } from './ArchiveReviews';
import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';

export interface DownloadProgress {
  status: 'pending' | 'started' | 'done' | 'failed';
  skipped: number;
  message?: string;
}

interface Download {
  selection: ArchiveDownloadRequest | PreviewSource;
  owner: string;
  progress: DownloadProgress;
}

interface Ticket extends Download {
  authorization: string;
  role: string;
  authenticator: string;
  expires: number;
}

// A native form submission cannot set authentication headers. Exchange a short-lived,
// single-use nonce for the exact POST issued by this user, before normal CRM authentication.
export class DocumentArchiveTickets {
  private readonly tickets = new Map<string, Ticket>();
  private readonly downloads = new WeakMap<IncomingMessage, Download>();

  private readonly transfers = new Map<
    string,
    { owner: string; progress: DownloadProgress; started?: () => boolean }
  >();

  status(context: Context, actor: DocumentActor, ticket: unknown) {
    const transfer = typeof ticket === 'string' ? this.transfers.get(ticket) : undefined;
    if (!transfer || transfer.owner !== downloadIdentity(actor)) return context.throw(404, 'Загрузка не найдена.');
    if (transfer.progress.status === 'pending' && transfer.started?.()) transfer.progress.status = 'started';
    return { ...transfer.progress };
  }

  issue(context: Context, actor: DocumentActor, selection: Download['selection']) {
    const authorization = context.get('authorization');
    if (!actor.userId || !authorization) context.throw(401, 'Войдите в систему.');
    const ticket = randomBytes(32).toString('base64url');
    const lifetime = 60000;
    const owner = downloadIdentity(actor);
    const progress: DownloadProgress = { status: 'pending', skipped: 0 };
    this.transfers.set(ticket, { owner, progress });
    this.tickets.set(ticket, {
      owner,
      progress,
      selection,
      authorization,
      role: context.get('x-role'),
      authenticator: context.get('x-authenticator'),
      expires: Date.now() + lifetime,
    });
    setTimeout(() => {
      if (this.tickets.delete(ticket)) this.transfers.delete(ticket);
    }, lifetime).unref();
    return { ticket };
  }

  register(plugin: Plugin) {
    const prefix = (plugin.app.resourceManager.options.prefix ?? '/api').replace(/\/$/, '');
    plugin.app.use(
      async (ctx, next) => {
        if (
          ctx.method !== 'POST' ||
          ctx.path !== prefix + '/processDocuments:downloadArchive' ||
          !ctx.is('application/x-www-form-urlencoded')
        )
          return next();
        const ticket = (ctx.request.body as { ticket?: unknown } | undefined)?.ticket;
        if (ctx.querystring || ctx.get('sec-fetch-site') === 'cross-site' || typeof ticket !== 'string')
          return ctx.throw(403);
        const saved = this.tickets.get(ticket);
        this.tickets.delete(ticket);
        if (!saved || saved.expires <= Date.now()) {
          if (saved) this.transfers.delete(ticket);
          return ctx.throw(403, 'Срок действия запроса истёк. Повторите скачивание.');
        }
        ctx.req.headers.authorization = saved.authorization;
        ctx.req.headers['x-role'] = saved.role;
        ctx.req.headers['x-authenticator'] = saved.authenticator;
        ctx.request.body = {};
        const { owner, selection, progress } = saved;
        this.downloads.set(ctx.req, { owner, selection, progress });
        const response = ctx.res;
        this.transfers.set(ticket, {
          owner,
          progress,
          started: () => response.headersSent && response.statusCode === 200,
        });
        response.once('close', () => {
          this.transfers.set(ticket, { owner, progress });
          if (progress.status !== 'failed')
            progress.status = response.writableFinished && response.statusCode < 400 ? 'done' : 'failed';
          setTimeout(() => this.transfers.delete(ticket), 60000).unref();
        });
        try {
          await next();
        } finally {
          this.downloads.delete(ctx.req);
          delete ctx.req.headers.authorization;
        }
      },
      { tag: 'log-company-archive', after: 'bodyParser', before: 'dataSource' },
    );
  }

  take(context: Context, actor: DocumentActor) {
    const saved = this.downloads.get(context.req);
    if (!saved) return;
    this.downloads.delete(context.req);
    if (downloadIdentity(actor) !== saved.owner) context.throw(403, 'Доступ изменился.');
    return saved;
  }
}
