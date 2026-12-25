/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type { Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { QueryTypes } from 'sequelize';
import { MentionConflict, NotificationUnavailable, type StoredMentions } from '../../application/DiscussionMentions';
import type { DiscussionAttachmentTransaction } from '../../application/ports/DiscussionAttachmentRepository';
import type { WriteRunDiscussionComment } from '../../application/WriteRunDiscussionComment';
import { canRead, visibleRows, type RunDiscussionContext } from './DiscussionAccess';
import { DiscussionMentionDelivery } from './DiscussionMentionDelivery';
import type { NocoBaseRunDiscussion } from './NocoBaseRunDiscussion';

type Content = 'text' | 'files' | 'both';
interface SourceFile {
  id: string;
  fileName: string;
  size: number;
}
interface Message extends Pick<StoredMentions, 'forwardedFrom' | 'links'> {
  text: string;
  files?: SourceFile[];
}
interface Target {
  runId: string;
  processNumber: number;
}

export class ProcessDiscussionDestination {
  constructor(
    private readonly plugin: Plugin,
    private readonly discussion: NocoBaseRunDiscussion,
    private readonly write: WriteRunDiscussionComment,
  ) {}

  async options(ctx: RunDiscussionContext, number?: number, content: Content = 'text') {
    const { db } = this.plugin;
    const rows = await db.sequelize.query<Target>(
      `SELECT CAST(transport_run_id AS TEXT) AS "runId",trip_number AS "processNumber"
       FROM logistics_trip_memberships WHERE trip_number IN (
         SELECT DISTINCT trip_number FROM logistics_trip_memberships
         ${number ? 'WHERE trip_number=:number' : ''}
         ORDER BY trip_number DESC LIMIT 30
       ) ORDER BY trip_number DESC,transport_run_id`,
      { type: QueryTypes.SELECT, replacements: { number } },
    );
    if (!rows.length) return [];
    const visible = await visibleRows(db, ctx, 'transport_runs', { id: { $in: rows.map((row) => row.runId) } }, ['id']);
    const ids = new Set(visible.map((row) => String(row.get('id'))));
    const choices = new Map<number, Target>();
    for (const row of rows) {
      if (ids.has(row.runId) && !choices.has(row.processNumber)) choices.set(row.processNumber, row);
    }
    const [first] = choices.values();
    // Row scopes have already been applied to every run. Field permissions are shared by the resource.
    if (!first || !(await this.canPost(ctx, first.runId, content))) return [];
    return [...choices.values()];
  }

  private async canPost(ctx: RunDiscussionContext, runId: string, content: Content, tx?: Transaction) {
    for (const action of ['list', 'create'] as const) {
      const permission = await this.discussion.permissions(ctx, runId, action, tx);
      if (content !== 'files' && !canRead(permission, 'text')) return false;
      if (content !== 'text' && !canRead(permission, 'attachment')) return false;
    }
    return true;
  }

  // The caller rolls back the entire batch on any non-success result.
  async publish(
    ctx: RunDiscussionContext,
    target: Target,
    messages: Message[],
    requestId: string,
    version: string,
    tx: Transaction,
    copy?: (file: SourceFile) => Promise<string>,
  ) {
    const actor = ctx.state.currentUser?.id;
    const hasFiles = messages.some((row) => row.files?.length || row.links?.length);
    const content = hasFiles ? (messages.some((row) => row.text) ? 'both' : 'files') : 'text';
    if (!actor || !tx || !messages.length || !(await this.canPost(ctx, target.runId, content, tx))) return 'denied';
    if ((await this.discussion.processNumber(target.runId, tx)) !== target.processNumber) return 'changed';
    const delivery = new DiscussionMentionDelivery(this.plugin, ctx, this.discussion);
    try {
      for (const [index, { text, forwardedFrom, files, links }] of messages.entries()) {
        if (!text && !files?.length && !links?.length) return 'denied';
        if (files?.length && !copy) return 'denied';
        // Keep retry keys separate from UUIDs supplied by the normal discussion composer.
        const key = createHash('sha256')
          .update(requestId + ':' + index)
          .digest('hex')
          .slice(0, 32);
        await this.write.execute(
          {
            actorId: String(actor),
            runId: target.runId,
            text,
            forwardedFrom,
            links,
            attachmentIds: [],
            submission: { requestId: 'cf:' + key, mentions: [] },
            chatForwardVersion: version,
          },
          delivery,
          tx as unknown as DiscussionAttachmentTransaction,
          files?.length && copy
            ? async () => {
                const ids: string[] = [];
                for (const file of files) ids.push(await copy(file));
                return ids;
              }
            : undefined,
        );
      }
      return 'ok';
    } catch (error) {
      if (error instanceof MentionConflict) return 'conflict';
      if (error instanceof NotificationUnavailable) return 'unavailable';
      throw error;
    }
  }
}
