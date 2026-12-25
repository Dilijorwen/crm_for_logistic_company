/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Model, Transaction } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import {
  mentionKey,
  type MentionOption,
  type MentionReference,
  type VisibleMention,
  unavailableLabel,
} from '../../../shared/discussionMentions';
import { canRead, visibleRows, type RunDiscussionContext } from './DiscussionAccess';
import type { NocoBaseRunDiscussion } from './NocoBaseRunDiscussion';

type Target = MentionOption & { sourceId?: string };
const workspace = '/admin/lclogworkspace/view/';

export function discussionUrl(runId: string, commentId: string) {
  return (
    workspace + 'lcwsrecordpopup/tab/lcwsrundiscussiontab/filterbytk/' + runId + '%3A0?discussionComment=' + commentId
  );
}

function cardUrl(target: Target) {
  if (target.type === 'run') return workspace + 'lcwsrecordpopup/tab/lcwsruntab/filterbytk/' + target.id + '%3A0';
  if (target.type === 'shipment')
    return (
      workspace + 'lcwsshippagepopup/tab/lcwsshipmentfulltab/filterbytk/' + target.id + '/sourceid/' + target.sourceId
    );
  if (target.type === 'cargo') return '/admin/lccargoorders/view/lccargoordersblockcolidvalue/filterbytk/' + target.id;
}

export class DiscussionMentionDirectory {
  constructor(
    private readonly db: Database,
    private readonly ctx: RunDiscussionContext,
    private readonly discussion: NocoBaseRunDiscussion,
  ) {}

  async members(number: number, transaction?: Transaction) {
    const rows = await this.db.sequelize.query<{ id: string }>(
      'SELECT CAST(transport_run_id AS TEXT) AS id FROM logistics_trip_memberships WHERE trip_number = :number ORDER BY transport_run_id',
      { type: QueryTypes.SELECT, replacements: { number }, transaction },
    );
    return rows.map(({ id }) => id);
  }

  private async employees(query: string, ids?: string[], transaction?: Transaction): Promise<Target[]> {
    if (ids && !ids.length) return [];
    const rows: Model[] = await this.db.getRepository('users').find({
      fields: ['id', 'nickname', 'username'],
      ...(ids
        ? { filter: { id: { $in: ids } } }
        : {
            limit: 30,
            sort: ['nickname', 'id'],
            ...(query && {
              filter: {
                $or: [
                  { nickname: { $includes: query } },
                  { username: { $includes: query } },
                  ...(/^[1-9]\d{0,15}$/.test(query) ? [{ id: query }] : []),
                ],
              },
            }),
          }),
      transaction,
    });
    return rows
      .filter((row) => Number.isSafeInteger(Number(row.get('id'))))
      .map((row) => {
        const id = String(row.get('id'));
        const username = row.get('username') as string | null;
        const label = (row.get('nickname') as string | null)?.trim() || username || 'Сотрудник №' + id;
        return { type: 'user', id, label, detail: username && username !== label ? username + ' · №' + id : '№' + id };
      });
  }

  private async records(runId: string, transaction?: Transaction): Promise<Target[]> {
    const allowed = (resource: string, field: string) => canRead(this.ctx.can?.({ resource, action: 'list' }), field);
    const number = await this.discussion.processNumber(runId, transaction);
    const ids = number ? await this.members(number, transaction) : [runId];
    const runs = await visibleRows(
      this.db,
      this.ctx,
      'transport_runs',
      { id: { $in: ids } },
      ['id', 'vehicle_id'],
      transaction,
    );
    const visible = runs.map((row) => String(row.get('id')));
    if (!visible.includes(runId)) return [];
    const targets: Target[] = [];
    if (allowed('transport_runs', 'registration_number_input')) {
      // The public registration_number_input field is virtual and reads its value from the vehicle.
      const vehicleIds = runs.map((row) => row.get('vehicle_id')).filter(Boolean);
      const vehicles: Model[] = vehicleIds.length
        ? await this.db.getRepository('vehicles').find({
            filter: { id: { $in: vehicleIds } },
            fields: ['id', 'registration_number'],
            transaction,
          })
        : [];
      const plates = new Map(vehicles.map((row) => [String(row.get('id')), row.get('registration_number')]));
      for (const run of runs) {
        const plate = plates.get(String(run.get('vehicle_id')));
        if (plate) targets.push({ type: 'run', id: String(run.get('id')), label: 'ТС ' + plate });
      }
    }
    if (!allowed('shipments', 'shipment_number') || !allowed('transport_runs', 'shipments')) return targets;
    const links: Model[] = await this.db.getRepository('transport_run_shipments').find({
      filter: { transport_run_id: { $in: visible } },
      fields: ['transport_run_id', 'shipment_id'],
      transaction,
    });
    if (!links.length) return targets;
    const sources = new Map(links.map((row) => [String(row.get('shipment_id')), String(row.get('transport_run_id'))]));
    const shipments = await visibleRows(
      this.db,
      this.ctx,
      'shipments',
      { id: { $in: [...sources.keys()] } },
      ['id', 'shipment_number'],
      transaction,
    );
    const shipmentIds = shipments.map((row) => String(row.get('id')));
    if (!shipmentIds.length) return targets;
    const cards = number
      ? await this.db.sequelize.query<{ shipment_id: string; card_number: number }>(
          'SELECT shipment_id, card_number FROM logistics_process_cards WHERE trip_number = :number AND shipment_id IN (:shipmentIds)',
          { type: QueryTypes.SELECT, replacements: { number, shipmentIds }, transaction },
        )
      : [];
    const numbers = new Map(cards.map((row) => [String(row.shipment_id), row.card_number]));
    for (const row of shipments) {
      const id = String(row.get('id'));
      const shipment = row.get('shipment_number');
      targets.push({
        type: 'shipment',
        id,
        label: 'ДТ №' + (numbers.get(id) ?? shipment),
        sourceId: sources.get(id),
        ...(numbers.has(id) && shipment && { detail: String(shipment) }),
      });
    }
    if (
      allowed('cargo_orders', 'id') &&
      (allowed('cargo_orders', 'shipment') || allowed('cargo_orders', 'shipment_id'))
    ) {
      const orders = await visibleRows(
        this.db,
        this.ctx,
        'cargo_orders',
        { shipment_id: { $in: shipmentIds } },
        ['id'],
        transaction,
      );
      for (const row of orders) {
        const id = String(row.get('id'));
        targets.push({ type: 'cargo', id, label: 'Карго КГ-' + id });
      }
    }
    return targets;
  }

  async search(runId: string, query: string): Promise<MentionOption[]> {
    const records = (await this.records(runId)).filter(({ label, detail }) =>
      [label, detail].some((value) => value?.toLocaleLowerCase().includes(query.toLocaleLowerCase())),
    );
    return [...(await this.employees(query)), ...records].map(({ type, id, label, detail }) => ({
      type,
      id,
      label,
      detail,
    }));
  }

  async resolve(runId: string, refs: MentionReference[], transaction?: Transaction) {
    const users = [...new Set(refs.filter((ref) => ref.type === 'user').map((ref) => ref.id))];
    const results = await this.employees('', users, transaction);
    if (refs.some((ref) => ref.type !== 'user')) results.push(...(await this.records(runId, transaction)));
    return new Map(results.map((option) => [mentionKey(option), option]));
  }

  async present(rows: Awaited<ReturnType<NocoBaseRunDiscussion['list']>>['data'], anchor: string) {
    const groups = new Map<string, MentionReference[]>();
    for (const row of rows) {
      if (!row.references?.length) continue;
      const key = row.runId ?? anchor;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)?.push(...row.references);
    }
    const resolved = new Map<string, Map<string, Target>>();
    for (const [runId, refs] of groups) resolved.set(runId, await this.resolve(runId, refs));
    return rows.map(({ references, ...row }) => {
      const mentions = references?.map((ref): VisibleMention => {
        const target = resolved.get(row.runId ?? anchor)?.get(mentionKey(ref));
        return target
          ? { offset: ref.offset, type: target.type, label: target.label }
          : { offset: ref.offset, label: unavailableLabel };
      });
      return { ...row, ...(mentions && { mentions }) };
    });
  }

  async open(runId: string, commentId: string, offset: number) {
    const permission = await this.discussion.permissions(this.ctx, runId, 'list');
    if (!permission || !canRead(permission, 'text')) return;
    const { data } = await this.discussion.list(runId, { params: { fields: ['text'] } }, 1, true, commentId);
    const ref = data.find((row) => String(row.id) === commentId)?.references?.find((item) => item.offset === offset);
    if (!ref || ref.type === 'user') return;
    const target = (await this.resolve(runId, [ref])).get(mentionKey(ref));
    return target && cardUrl(target);
  }
}
