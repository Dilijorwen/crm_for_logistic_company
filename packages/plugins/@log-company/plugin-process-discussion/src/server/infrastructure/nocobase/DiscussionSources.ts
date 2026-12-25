/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type { Database, Model, Transaction } from '@nocobase/database';
import type PluginFileManager from '@nocobase/plugin-file-manager/server';
import type { AttachmentModel } from '@nocobase/plugin-file-manager/server';
import { QueryTypes } from 'sequelize';
import { forwardableText, type CommentKey, type CommentSelection } from '../../application/ForwardableComment';
import type { StoredMentions } from '../../application/DiscussionMentions';
import { canRead, visibleRows, type RunDiscussionContext } from './DiscussionAccess';
import { discussionUrl } from './DiscussionMentionDirectory';
import { RUN_COMMENTS_COLLECTION } from './NocoBaseRunDiscussion';

interface SourceRow extends CommentKey {
  owner: CommentSelection['kind'];
  ownerId: string;
  anchor: string;
  authorId?: string;
  label: string;
  row: Model;
}

export class DiscussionSources {
  constructor(
    private readonly db: Database,
    private readonly storage?: Pick<PluginFileManager, 'getFileStream'>,
  ) {}

  async files(ctx: RunDiscussionContext, keys: CommentKey[], selection?: CommentSelection, transaction?: Transaction) {
    const visible = await this.resolve(ctx, keys, false, transaction, true);
    return visible.flatMap((row) => {
      if (selection && (row.owner !== selection.kind || row.ownerId !== selection.ownerId || row.id !== selection.id))
        return [];
      const files = (row.row.get('attachment') as Model[] | undefined) ?? [];
      return files.map((file) => this.fileInfo(row, file));
    });
  }

  async links(ctx: RunDiscussionContext, ids: string[], selection?: CommentSelection, transaction?: Transaction) {
    const visible = await this.resolve(
      ctx,
      ids.map((id) => ({ kind: 'run', id })),
      false,
      transaction,
      true,
    );
    return visible.flatMap((row) => {
      if (selection && (row.owner !== selection.kind || row.ownerId !== selection.ownerId || row.id !== selection.id))
        return [];
      const data = row.row.get('mention_data') as StoredMentions | undefined;
      return data?.links?.map((link, position) => ({ ...link, messageId: row.id, position })) ?? [];
    });
  }

  private fileInfo(row: SourceRow, file: Model) {
    const fileId = String(file.get('id'));
    const title = String(file.get('title') || file.get('filename') || 'Файл');
    const ext = String(file.get('extname') || '');
    const name = title.toLowerCase().endsWith(ext.toLowerCase()) ? title : title + ext;
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          row.kind,
          row.id,
          fileId,
          file.get('storageId'),
          file.get('path'),
          file.get('filename'),
          file.get('createdAt'),
        ]),
      )
      .digest('hex');
    return {
      kind: row.kind,
      ownerId: row.id,
      fileId,
      fingerprint,
      name,
      size: Number(file.get('size')) || undefined,
      canDownload: true,
    };
  }

  async download(ctx: RunDiscussionContext, key: CommentKey, fileId: string, fingerprint: string) {
    if (!this.storage) return;
    const [item] = await this.resolve(ctx, [key], false, undefined, true);
    if (!item) return;
    const files = item.row.get('attachment') as Model[] | undefined;
    const file = files?.find((f) => String(f.get('id')) === fileId);
    if (!file) return;
    const meta = this.fileInfo(item, file);
    if (meta.fingerprint !== fingerprint) return;
    const { stream } = await this.storage.getFileStream(file.get({ plain: true }) as AttachmentModel);
    return { filename: meta.name, content: stream };
  }

  async read(ctx: RunDiscussionContext, selection: CommentSelection, transaction?: Transaction) {
    const kind = selection.kind === 'shipment' ? 'shipment' : 'run';
    const [item] = await this.resolve(ctx, [{ kind, id: selection.id }], true, transaction);
    if (!item || item.owner !== selection.kind || item.ownerId !== selection.ownerId) return;
    const refs = (item.row.get('mention_data') as StoredMentions | undefined)?.refs;
    const raw = String(item.row.get('text') ?? '');
    const text = forwardableText(raw, refs);
    if (!text) return;
    const version = createHash('sha256')
      .update(JSON.stringify([kind, item.id, item.owner, item.ownerId, raw, refs]))
      .digest('hex');
    return { kind: item.kind, id: item.id, text, version };
  }

  async details(ctx: RunDiscussionContext, sources: CommentKey[]) {
    const rows = await this.resolve(ctx, sources, false);
    const ids = [...new Set(rows.flatMap((row) => (row.authorId ? [row.authorId] : [])))];
    const authors: Model[] = ids.length
      ? await this.db.getRepository('users').find({
          filter: { id: { $in: ids } },
          fields: ['id', 'nickname', 'username'],
        })
      : [];
    const names = new Map(
      authors.map((row) => [String(row.get('id')), String(row.get('nickname') || row.get('username') || '')]),
    );
    return rows.map(({ kind, id, label, authorId, row }) => ({
      kind,
      id,
      label,
      ...(authorId && {
        author: (row.get('mention_data') as StoredMentions | undefined)?.forwardedFrom || names.get(authorId),
      }),
    }));
  }

  async open(ctx: RunDiscussionContext, source: CommentKey) {
    const [item] = await this.resolve(ctx, [source], false);
    if (!item) return;
    if (item.kind === 'run') return discussionUrl(item.anchor, item.id);
    return (
      '/admin/lclogworkspace/view/lcwsshippagepopup/tab/lcwsshipmentfulltab/filterbytk/' +
      item.ownerId +
      (item.anchor ? '/sourceid/' + item.anchor : '') +
      '?discussionComment=' +
      item.id
    );
  }

  private async resolve(
    ctx: RunDiscussionContext,
    sources: CommentKey[],
    withText: boolean,
    transaction?: Transaction,
    attachments = false,
  ) {
    const result: SourceRow[] = [];
    const permission = ctx.can?.({ resource: 'shipment_comments', action: 'list' });
    if (!permission || !canRead(permission, attachments ? 'attachment' : 'text')) return result;
    const appends = attachments ? ['attachment'] : undefined;
    const fields = ['id', ...(withText ? ['text'] : []), ...(canRead(permission, 'createdBy') ? ['createdById'] : [])];
    const author = (row: Model) => (row.get('createdById') == null ? undefined : String(row.get('createdById')));
    const select = (kind: CommentKey['kind']) => [
      ...new Set(sources.filter((key) => key.kind === kind).map((key) => key.id)),
    ];
    const shipmentIds = select('shipment');
    const runIds = select('run');
    // Lock both collections in a stable order, including mixed batches of linked files.
    if (transaction && this.db.sequelize.getDialect() === 'postgres') {
      for (const [table, ids] of [
        ['shipment_comments', shipmentIds],
        [RUN_COMMENTS_COLLECTION, runIds],
      ] as const) {
        if (!ids.length) continue;
        await this.db.sequelize.query('SELECT id FROM ' + table + ' WHERE id IN (:ids) ORDER BY id FOR SHARE', {
          replacements: { ids },
          type: QueryTypes.SELECT,
          transaction,
        });
      }
    }
    if (shipmentIds.length) {
      const comments = await visibleRows(
        this.db,
        ctx,
        'shipment_comments',
        { id: { $in: shipmentIds } },
        [...fields, 'shipment_id'],
        transaction,
        appends,
      );
      const parents = [...new Set(comments.map((row) => String(row.get('shipment_id'))))];
      const showNumber = canRead(ctx.can?.({ resource: 'shipments', action: 'list' }), 'shipment_number');
      const shipments = parents.length
        ? await visibleRows(
            this.db,
            ctx,
            'shipments',
            { id: { $in: parents } },
            showNumber ? ['id', 'shipment_number'] : ['id'],
            transaction,
          )
        : [];
      const numbers = new Map(shipments.map((row) => [String(row.get('id')), row.get('shipment_number')]));
      const anchor =
        !withText && !attachments && sources.length === 1 && shipments.length
          ? await this.shipmentAnchor(ctx, parents[0])
          : '';
      for (const row of comments) {
        const ownerId = String(row.get('shipment_id'));
        if (!numbers.has(ownerId)) continue;
        const number = numbers.get(ownerId);
        result.push({
          kind: 'shipment',
          owner: 'shipment',
          id: String(row.get('id')),
          ownerId,
          anchor,
          label: number ? 'Поставка №' + number : 'Карточка ДТ',
          authorId: author(row),
          row,
        });
      }
    }
    // A shipment-specific comment filter cannot grant access to vehicle/process comments.
    if (!runIds.length || Object.keys(permission.params?.filter ?? {}).length) return result;
    const rows: Model[] = await this.db.getRepository(RUN_COMMENTS_COLLECTION).find({
      filter: { id: { $in: runIds } },
      ...(appends && { appends }),
      fields: [
        ...fields,
        'transport_run_id',
        'process_number',
        ...(withText || attachments || canRead(permission, 'createdBy') ? ['mention_data'] : []),
      ],
      transaction,
    });
    const direct = rows.flatMap((row) =>
      row.get('transport_run_id') == null ? [] : [String(row.get('transport_run_id'))],
    );
    const processes = [
      ...new Set(rows.flatMap((row) => (row.get('process_number') ? [Number(row.get('process_number'))] : []))),
    ];
    const members = processes.length
      ? await this.db.sequelize.query<{ id: string; trip_number: number }>(
          'SELECT CAST(transport_run_id AS TEXT) AS id, trip_number FROM logistics_trip_memberships WHERE trip_number IN (:processes) ORDER BY transport_run_id' +
            (transaction && this.db.sequelize.getDialect() === 'postgres' ? ' FOR SHARE' : ''),
          { type: QueryTypes.SELECT, replacements: { processes }, transaction },
        )
      : [];
    const anchors = [...new Set([...direct, ...members.map((row) => row.id)])];
    if (!anchors.length) return result;
    const showPlate = canRead(ctx.can?.({ resource: 'transport_runs', action: 'list' }), 'registration_number_input');
    const runs = await visibleRows(
      this.db,
      ctx,
      'transport_runs',
      { id: { $in: anchors } },
      showPlate ? ['id', 'registration_number_input'] : ['id'],
      transaction,
    );
    const visible = new Map(runs.map((row) => [String(row.get('id')), row.get('registration_number_input')]));
    for (const row of rows) {
      const process = row.get('process_number');
      const ownerId = String(process || row.get('transport_run_id'));
      const anchor = process
        ? members.find((m) => String(m.trip_number) === ownerId && visible.has(m.id))?.id
        : ownerId;
      if (!anchor || !visible.has(anchor)) continue;
      const plate = visible.get(anchor);
      result.push({
        kind: 'run',
        owner: process ? 'process' : 'run',
        id: String(row.get('id')),
        ownerId,
        anchor,
        authorId: author(row),
        label: process ? 'Процесс №' + ownerId : plate ? 'ТС ' + plate : 'ТС',
        row,
      });
    }
    return result;
  }

  private async shipmentAnchor(ctx: RunDiscussionContext, shipmentId: string) {
    if (
      !this.db.getCollection('transport_run_shipments') ||
      !canRead(ctx.can?.({ resource: 'transport_runs', action: 'list' }), 'shipments')
    )
      return '';
    const links: Model[] = await this.db
      .getRepository('transport_run_shipments')
      .find({ filter: { shipment_id: shipmentId }, fields: ['transport_run_id'] });
    if (!links.length) return '';
    const [visible] = await visibleRows(
      this.db,
      ctx,
      'transport_runs',
      { id: { $in: links.map((row) => row.get('transport_run_id')) } },
      ['id'],
    );
    return visible ? String(visible.get('id')) : '';
  }
}
