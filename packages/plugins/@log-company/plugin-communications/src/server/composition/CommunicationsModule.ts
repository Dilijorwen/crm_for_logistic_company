/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type Documents from '@log-company/plugin-process-documents';
import { ForwardFiles } from '../application/ForwardFiles';
import { FileForwardController } from '../interfaces/http/FileForwardController';
import type { Plugin } from '@nocobase/server';
import type { Context } from '@nocobase/actions';
import type { Transaction } from '@nocobase/database';
import type Chats from '@log-company/plugin-chats';
import type Discussions from '@log-company/plugin-process-discussion';
import { ProcessAttachmentCopies } from '../infrastructure/ProcessAttachmentCopies';
import { ForwardToProcess } from '../application/ForwardToProcess';
import { ProcessForwardController } from '../interfaces/http/ProcessForwardController';
import { ForwardDiscussion } from '../application/ForwardDiscussion';
import { DiscussionForwardController } from '../interfaces/http/DiscussionForwardController';

export class CommunicationsModule {
  constructor(private readonly plugin: Plugin) {}

  initialize() {
    new ProcessForwardController<Transaction>(this.plugin, (ctx) => this.toProcess(ctx)).register();
    new FileForwardController<Transaction>(this.plugin, (ctx) => this.files(ctx)).register();
    new DiscussionForwardController<Transaction>(this.plugin, (ctx) => this.forReader(ctx)).register();
  }

  private toProcess(ctx: Context) {
    const { app } = this.plugin;
    const actor = ctx.state.currentUser?.id;
    const chatPlugin = app.pm.get<Chats>('@log-company/plugin-chats');
    const chats = chatPlugin?.discussionForwards;
    const destination = app.pm.get<Discussions>('@log-company/plugin-process-discussion')?.discussionDestination;
    if (!actor || !chats?.parts || !destination) return;
    const copies = new ProcessAttachmentCopies(this.plugin, String(actor), async (id, user, tx) => {
      if (!chatPlugin.chatFiles) throw new Error('Файлы чата недоступны.');
      return chatPlugin.chatFiles.download.execute(id, user, undefined, tx);
    });
    return new ForwardToProcess<Transaction>({
      digest: (value) => createHash('sha256').update(value).digest('hex'),
      transaction: (work) => copies.transaction(work),
      read: async (chat, ids, tx, items) => {
        if (!items) return chats.texts(String(actor), chat, ids, tx);
        const rows = await chats.parts(String(actor), chat, items, tx);
        if (!rows) return;
        const linked = rows.filter((row) => row.links.length);
        if (linked.length) {
          const visible = await this.files(ctx)?.details(
            chat,
            linked.map((row) => row.id),
            tx,
          );
          if (linked.some((row) => visible?.get(row.id)?.size !== row.links.length)) return;
        }
        return rows;
      },
      options: (number, content) => destination.options(ctx, number, content),
      publish: (target, messages, key, version, tx) =>
        destination.publish(ctx, target, messages, key, version, tx, (file) => copies.copy(file, tx)),
    });
  }

  private files(ctx: Context) {
    const { app, db } = this.plugin;
    const actor = ctx.state.currentUser?.id;
    const chats = app.pm.get<Chats>('@log-company/plugin-chats')?.discussionForwards;
    if (!actor || !chats) return;
    const discussion = app.pm.get<Discussions>('@log-company/plugin-process-discussion')?.discussionSources;
    const docs = app.pm.get<Documents>('@log-company/plugin-process-documents')?.documentLinks;
    return new ForwardFiles<Transaction>(
      {
        digest: (value) => createHash('sha256').update(value).digest('hex'),
        transaction: (work) => db.sequelize.transaction(work),
        read: async (source, tx) => discussion?.read(ctx, source, tx),
        processLinks: async (ids, selection, tx) => (discussion ? discussion.links(ctx, ids, selection, tx) : []),
        files: async (keys, selection, tx) => (discussion ? discussion.files(ctx, keys, selection, tx) : []),
        document: async (key, tx) => {
          if (!docs) return;
          try {
            return await docs.files.describe(key, docs.actor(ctx), tx);
          } catch (error) {
            if (!(error instanceof Error && 'code' in error))
              app.logger.warn('Не удалось проверить документ пересылки.');
            return;
          }
        },
        write: (input, tx) => chats.write(input, tx),
        links: (actor, chat, ids, tx) => chats.links(actor, chat, ids, tx),
        preview: async (key, version) => docs?.files.protectedPreview(key, docs.actor(ctx), version),
        download: async ({ kind, ownerId, fileId, companyId, fingerprint }) => {
          if (kind === 'run' || kind === 'shipment')
            return discussion?.download(ctx, { kind, id: ownerId }, fileId, fingerprint);
          return docs?.files.download({ kind, ownerId, fileId, companyId }, docs.actor(ctx), fingerprint);
        },
      },
      String(actor),
    );
  }

  private forReader(ctx: Context) {
    const { app, db } = this.plugin;
    const actorId = ctx.state.currentUser?.id;
    const chats = app.pm.get<Chats>('@log-company/plugin-chats')?.discussionForwards;
    const discussions = app.pm.get<Discussions>('@log-company/plugin-process-discussion')?.discussionSources;
    if (!actorId || !chats || !discussions) return;
    return new ForwardDiscussion<Transaction>(
      {
        transaction: (work) => db.sequelize.transaction(work),
        read: (source, tx) => discussions.read(ctx, source, tx),
        write: (input, tx) => chats.write(input, tx),
        list: (user, chat, ids) => chats.list(user, chat, ids),
        details: (keys) => discussions.details(ctx, keys),
        open: (key) => discussions.open(ctx, key),
      },
      String(actorId),
    );
  }
}
