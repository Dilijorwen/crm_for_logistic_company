/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { QueryTypes } from 'sequelize';
import { canRead, visibleRows, type Permission, type RunDiscussionContext } from './DiscussionAccess';
import type { StoredMentions } from '../../application/DiscussionMentions';
import type { Database, Model, Transaction } from '@nocobase/database';
import type { RunDiscussionCommentInput } from '../../application/WriteRunDiscussionComment';
import type { DiscussionAttachmentTransaction } from '../../application/ports/DiscussionAttachmentRepository';

export type { RunDiscussionContext } from './DiscussionAccess';

interface CommentFile {
  id: string | number;
  title?: string;
  filename?: string;
  url?: string;
  extname?: string;
  size?: number;
}

export const RUN_COMMENTS_COLLECTION = 'transport_run_comments';
export const RUN_COMMENT_REQUESTS = 'transport_run_comment_requests';
type DiscussionOperation = 'list' | 'create' | 'destroy';
export class NocoBaseRunDiscussion {
  constructor(private readonly db: Database) {}

  async permissions(
    context: RunDiscussionContext,
    runId: string | string[],
    operation: DiscussionOperation,
    transaction?: Transaction,
  ) {
    const runPermission = context.can?.({ resource: 'transport_runs', action: 'list' });
    const discussion = context.can?.({ resource: 'shipment_comments', action: operation });
    // Shipment-specific scopes cannot be evaluated against messages belonging to a run.
    if (!runPermission || !discussion || (discussion.params?.filter && Object.keys(discussion.params.filter).length))
      return;
    const ids = Array.isArray(runId) ? runId : [runId];
    if (!ids.length) return;
    const rows = await visibleRows(this.db, context, 'transport_runs', { id: { $in: ids } }, ['id'], transaction);
    const visible = new Set(rows.map((row) => String(row.get('id'))));
    if (ids.every((id) => visible.has(id))) return discussion;
  }

  async processNumber(runId: string, transaction?: Transaction) {
    const postgres = this.db.sequelize.getDialect() === 'postgres';
    if (!postgres && !this.db.getCollection('logistics_trip_memberships')) return;
    const [membership] = await this.db.sequelize.query<{ trip_number: number }>(
      'SELECT trip_number FROM logistics_trip_memberships WHERE transport_run_id = :runId' +
        (postgres && transaction ? ' FOR SHARE' : ''),
      { type: QueryTypes.SELECT, replacements: { runId }, transaction },
    );
    return membership?.trip_number;
  }

  async transfer({
    transfers,
    transaction,
  }: {
    transfers: Array<{ from: number; to: number } | { from: number; runId: string }>;
    transaction: Transaction;
  }) {
    for (const entry of transfers) {
      await this.db.getRepository(RUN_COMMENTS_COLLECTION).update({
        filter: { process_number: entry.from },
        values: 'to' in entry ? { process_number: entry.to } : { transport_run_id: entry.runId, process_number: null },
        transaction,
      });
    }
  }

  private ownerFilter(runId: string | string[], number?: number) {
    const vehicle = { transport_run_id: Array.isArray(runId) ? { $in: runId } : runId };
    return number ? { $or: [vehicle, { process_number: number }] } : vehicle;
  }

  async remove(runId: string, commentId: string) {
    return this.db.sequelize.transaction(async (transaction) => {
      const number = await this.processNumber(runId, transaction);
      return this.db.getRepository(RUN_COMMENTS_COLLECTION).destroy({
        filter: { id: commentId, ...this.ownerFilter(runId, number) },
        transaction,
      });
    });
  }

  async list(
    runId: string | string[],
    permission: Permission,
    limit: number,
    includeProcess = false,
    focusId?: string,
  ) {
    const anchor = Array.isArray(runId) ? runId[0] : runId;
    const number = includeProcess ? await this.processNumber(anchor) : undefined;
    const allowed = (field: string) => canRead(permission, field);
    const repository = this.db.getRepository(RUN_COMMENTS_COLLECTION);
    const options = {
      filter: this.ownerFilter(runId, number),
      sort: ['-createdAt', '-id'],
      limit,
      fields: [
        'id',
        'createdAt',
        'process_number',
        'transport_run_id',
        ...(allowed('text') ? ['text'] : []),
        ...(allowed('text') || allowed('attachment') ? ['mention_data'] : []),
      ],
      appends: [...(allowed('attachment') ? ['attachment'] : []), ...(allowed('createdBy') ? ['createdBy'] : [])],
    };
    const [rows, count]: [Model[], number] = await repository.findAndCount(options);
    if (focusId && !rows.some((row) => String(row.get('id')) === focusId)) {
      const focused = await repository.findOne({ ...options, filter: { ...options.filter, id: focusId } });
      if (focused) {
        const createdAt = focused.get('createdAt');
        rows.push(focused);
        // Keep the surrounding conversation without loading every page back to an old link.
        for (const comparison of ['$lt', '$gt']) {
          const neighbors: Model[] = await repository.find({
            ...options,
            limit: 3,
            sort: comparison === '$lt' ? ['-createdAt', '-id'] : ['createdAt', 'id'],
            filter: {
              $and: [
                options.filter,
                { $or: [{ createdAt: { [comparison]: createdAt } }, { createdAt, id: { [comparison]: focusId } }] },
              ],
            },
          });
          for (const neighbor of neighbors) {
            if (!rows.some((row) => String(row.get('id')) === String(neighbor.get('id')))) rows.push(neighbor);
          }
        }
      }
    }
    return {
      data: rows.map((row) => {
        const record = row.toJSON();
        const data = record.mention_data as StoredMentions | undefined;
        return {
          id: record.id,
          runId: record.transport_run_id == null ? undefined : String(record.transport_run_id),
          processNumber: record.process_number ?? undefined,
          text: record.text,
          ...(data?.chatForwardVersion && { fromChat: true }),
          ...(allowed('createdBy') && data?.forwardedFrom && { forwardedFrom: data.forwardedFrom }),
          ...(allowed('attachment') && data?.links?.length && { links: data.links.map(() => ({})) }),
          references: allowed('text') ? data?.refs : undefined,
          createdAt: record.createdAt,
          createdBy: record.createdBy && {
            id: record.createdBy.id,
            nickname: record.createdBy.nickname,
            username: record.createdBy.username,
          },
          attachment: (record.attachment as CommentFile[] | undefined)?.map(
            ({ id, title, filename, url, extname, size }) => ({
              id,
              title,
              filename,
              url,
              extname,
              size,
            }),
          ),
        };
      }),
      meta: { count },
    };
  }

  async create(input: RunDiscussionCommentInput, transaction: DiscussionAttachmentTransaction): Promise<void> {
    const number = await this.processNumber(input.runId, transaction as unknown as Transaction);
    await this.db.getRepository(RUN_COMMENTS_COLLECTION).create({
      // plugin-users берёт автора из контекста и перезаписывает createdById при создании.
      context: { state: { currentUser: { id: input.actorId } } },
      values: {
        ...(number ? { process_number: number } : { transport_run_id: input.runId }),
        createdById: input.actorId,
        text: input.text,
        ...(input.submission && {
          mention_request: input.submission.requestId,
          mention_data: {
            ...(input.chatForwardVersion && {
              chatForwardVersion: input.chatForwardVersion,
              ...(input.forwardedFrom && { forwardedFrom: input.forwardedFrom }),
              ...(input.links?.length && { links: input.links }),
            }),
            refs: input.submission.mentions,
            runId: input.runId,
            attachmentIds: input.attachmentIds,
          } satisfies StoredMentions,
        }),
        attachment: input.attachmentIds,
      },
      transaction: transaction as unknown as Transaction,
    });
  }
}
