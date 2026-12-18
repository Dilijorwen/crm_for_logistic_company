/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { QueryTypes } from 'sequelize';
import { createUserProvider, parseJsonTemplate } from '@nocobase/acl';
import type { Context } from '@nocobase/actions';
import type { Database, Model, Transaction } from '@nocobase/database';
import type { RunDiscussionCommentInput } from '../../application/WriteRunDiscussionComment';
import type { DiscussionAttachmentTransaction } from '../../application/ports/DiscussionAttachmentRepository';

interface CommentFile {
  id: string | number;
  title?: string;
  filename?: string;
  url?: string;
  extname?: string;
  size?: number;
}

export const RUN_COMMENTS_COLLECTION = 'transport_run_comments';
type DiscussionOperation = 'list' | 'create' | 'destroy';
interface Permission {
  params?: {
    filter?: Record<string, unknown>;
    fields?: string[];
    appends?: string[];
    except?: string[];
    whitelist?: string[];
    blacklist?: string[];
  };
}
export type RunDiscussionContext = Context & {
  can?: (request: { resource: string; action: string }) => Permission | null;
};

export class NocoBaseRunDiscussion {
  constructor(private readonly db: Database) {}

  async permissions(context: RunDiscussionContext, runId: string | string[], operation: DiscussionOperation) {
    const runPermission = context.can?.({ resource: 'transport_runs', action: 'list' });
    const discussion = context.can?.({ resource: 'shipment_comments', action: operation });
    // Shipment-specific scopes cannot be evaluated against messages belonging to a run.
    if (!runPermission || !discussion || (discussion.params?.filter && Object.keys(discussion.params.filter).length))
      return;
    const runFilter = runPermission.params?.filter;
    const filter = runFilter
      ? await parseJsonTemplate(runFilter, {
          state: context.state,
          timezone: context.get('x-timezone'),
          userProvider: createUserProvider({ db: this.db, currentUser: context.state.currentUser }),
        })
      : undefined;
    const ids = Array.isArray(runId) ? runId : [runId];
    if (!ids.length) return;
    const rows: Model[] = await this.db.getRepository('transport_runs').find({
      filter: { $and: [filter ?? {}, { id: { $in: ids } }] },
      fields: ['id'],
    });
    const visible = new Set(rows.map((row) => String(row.get('id'))));
    if (ids.every((id) => visible.has(id))) return discussion;
  }

  // Resolve only through a vehicle already checked against the NocoBase row scope.
  private async processNumber(runId: string, transaction?: Transaction) {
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

  async list(runId: string | string[], permission: Permission, limit: number, includeProcess = false) {
    const anchor = Array.isArray(runId) ? runId[0] : runId;
    const number = includeProcess ? await this.processNumber(anchor) : undefined;
    const { fields, appends, except } = permission.params ?? {};
    const allowed = (field: string) =>
      !except?.includes(field) && ((!fields && !appends) || fields?.includes(field) || appends?.includes(field));
    const repository = this.db.getRepository(RUN_COMMENTS_COLLECTION);
    const [rows, count]: [Model[], number] = await repository.findAndCount({
      filter: this.ownerFilter(runId, number),
      sort: ['-createdAt', '-id'],
      limit,
      fields: ['id', 'createdAt', 'process_number', 'transport_run_id', ...(allowed('text') ? ['text'] : [])],
      appends: [...(allowed('attachment') ? ['attachment'] : []), ...(allowed('createdBy') ? ['createdBy'] : [])],
    });
    return {
      data: rows.map((row) => {
        const record = row.toJSON();
        return {
          id: record.id,
          runId: record.transport_run_id == null ? undefined : String(record.transport_run_id),
          processNumber: record.process_number ?? undefined,
          text: record.text,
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
      values: {
        ...(number ? { process_number: number } : { transport_run_id: input.runId }),
        createdById: input.actorId,
        text: input.text,
        attachment: input.attachmentIds,
      },
      transaction: transaction as unknown as Transaction,
    });
  }
}
