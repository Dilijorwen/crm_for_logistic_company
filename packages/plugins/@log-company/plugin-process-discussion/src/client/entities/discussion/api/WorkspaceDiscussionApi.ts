/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';

import type { MentionOption, MentionSubmission, VisibleMention } from '../../../../shared/discussionMentions';

type Entity = 'run' | 'shipment';
type Id = string | number;

export interface WorkspaceDiscussionMessage {
  id: Id;
  mentions?: VisibleMention[];
  notificationId?: string;
  fromChat?: boolean;
  forwardedFrom?: string;
  links?: Array<{ name?: string; size?: number; canDownload?: boolean }>;
  messageKey?: string;
  runId?: Id;
  shipment_id?: Id;
  processNumber?: number;
  canDestroy?: boolean;
  source?: string;
  text?: string;
  createdAt?: string;
  createdBy?: { id?: Id; nickname?: string; username?: string };
  attachment?: Array<{ id: Id; title?: string; filename?: string; url?: string; extname?: string; size?: number }>;
}

interface EntityRef {
  id: Id;
  registration_number?: string;
  registration_number_input?: string;
  label?: string;
}
interface DiscussionGroup {
  runIds: string[];
  vehicles: Array<EntityRef & { shipmentIds: string[] }>;
  cardNumbers?: Record<string, number>;
}
interface MessagePage {
  data: WorkspaceDiscussionMessage[];
  meta?: { count?: number; allowedActions?: { destroy?: Id[] } };
}

export class WorkspaceDiscussionApi {
  constructor(private readonly api: Pick<APIClient, 'resource' | 'request'>) {}

  async list(origin: Entity, id: Id, page: number, pageSize: number, focusId?: string) {
    const { runs, shipments } = await this.findScope(origin, id);
    const scopeKey = JSON.stringify([[...runs.keys()].sort(), [...shipments.keys()].sort()]);
    const limit = page * pageSize;
    const pages = (
      await Promise.all([
        this.messages('run', runs, limit, origin === 'run' ? focusId : undefined),
        this.messages('shipment', shipments, limit),
      ])
    ).flat();
    const result = pages
      .flatMap(({ data }) => data)
      .sort(
        (a, b) =>
          Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? '') ||
          compareMessageIds(b.id, a.id) ||
          (b.messageKey ?? '').localeCompare(a.messageKey ?? ''),
      );
    const data = result.slice(limit - pageSize, limit);
    const focus = focusId ? result.find((row) => row.messageKey === origin + ':' + focusId) : undefined;
    if (origin === 'shipment' && focusId && !focus && shipments.has(String(id))) {
      const page = await available(() => this.shipmentComments([id], 1, focusId));
      const row = page?.data.find((item) => String(item.id) === focusId);
      if (row) {
        const current = [row];
        if (row.createdAt) {
          for (const direction of ['before', 'after'] as const) {
            const nearby = await available(() =>
              this.shipmentComments([id], 3, focusId, { direction, createdAt: row.createdAt as string }),
            );
            if (nearby) current.push(...nearby.data);
          }
        }
        for (const entry of current) {
          const messageKey = 'shipment:' + entry.id;
          if (!data.some((item) => item.messageKey === messageKey))
            data.push({ ...entry, shipment_id: id, messageKey, source: shipments.get(String(id))?.label });
        }
      }
    }
    if (focus && !data.includes(focus)) {
      const index = result.indexOf(focus);
      for (const entry of result.slice(Math.max(0, index - 3), index + 4)) if (!data.includes(entry)) data.push(entry);
    }
    return {
      data,
      meta: { count: pages.reduce((count, item) => count + (item.meta?.count ?? item.data.length), 0) },
      scopeKey: JSON.stringify([scopeKey, pages.flatMap(({ readable }) => readable).sort()]),
    };
  }

  async shipmentComments(
    keys: Id[],
    limit: number,
    focusId?: string,
    neighbor?: { direction: 'before' | 'after'; createdAt: string },
  ): Promise<MessagePage> {
    if (!keys.length) return { data: [], meta: { count: 0 } };
    const multiple = keys.length > 1;
    const resource = multiple
      ? this.api.resource('shipment_comments')
      : this.api.resource('shipments.comments', keys[0]);
    const comparison = neighbor?.direction === 'after' ? '$gt' : '$lt';
    const windowFilter = neighbor
      ? {
          $or: [
            { createdAt: { [comparison]: neighbor.createdAt } },
            { createdAt: neighbor.createdAt, id: { [comparison]: focusId } },
          ],
        }
      : { id: focusId };
    const { data: page } = await resource.list(
      {
        page: 1,
        pageSize: limit,
        sort: neighbor?.direction === 'after' ? ['createdAt', 'id'] : ['-createdAt', '-id'],
        appends: ['createdBy', 'attachment'],
        ...(focusId && { filter: windowFilter }),
        ...(multiple && { filter: { shipment_id: { $in: keys } } }),
      },
      { skipNotify: true },
    );
    const allowed = page?.meta?.allowedActions?.destroy;
    const destroy = allowed ? new Set(allowed.map(String)) : undefined;
    return {
      data: (page?.data ?? []).map((item: WorkspaceDiscussionMessage) => ({
        ...item,
        canDestroy: destroy?.has(String(item.id)),
      })),
      meta: page?.meta,
    };
  }

  async remove(comment: WorkspaceDiscussionMessage): Promise<void> {
    if (comment.runId != null) {
      await this.api.request({
        url: 'workspaceRunDiscussion:destroy',
        method: 'post',
        params: { runId: comment.runId, filterByTk: comment.id },
        skipNotify: true,
      });
      return;
    }
    await this.api.resource('shipment_comments').destroy({ filterByTk: comment.id });
  }

  async mentionOptions(runId: Id, query: string): Promise<MentionOption[]> {
    const { data } = await this.api.request<{ data: { options: MentionOption[] } }>({
      url: 'workspaceRunDiscussion:mentionOptions',
      method: 'get',
      params: { runId, query },
      skipNotify: true,
    });
    return data.data.options;
  }

  async openMention(runId: Id, commentId: Id, offset: number) {
    const { data } = await this.api.request<{ data: { url: string } }>({
      url: 'workspaceRunDiscussion:openMention',
      method: 'get',
      params: { runId, commentId, offset },
      skipNotify: true,
    });
    return data.data.url;
  }

  async markNotificationsRead(ids: string[]) {
    if (!ids.length) return;
    await this.api.request({
      resource: 'notificationInAppMessages',
      action: 'updateMyOwn',
      method: 'post',
      params: { filter: { id: { $in: ids }, status: 'unread' }, values: { status: 'read' } },
      skipNotify: true,
    });
  }

  async send(
    runId: Id,
    text: string,
    attachmentIds: Id[],
    submission?: MentionSubmission | Pick<MentionSubmission, 'requestId'>,
  ): Promise<void> {
    await this.api.resource('workspaceRunDiscussion').create({ values: { runId, text, attachmentIds, ...submission } });
  }

  private async messages(type: Entity, records: Map<string, EntityRef>, limit: number, focusId?: string) {
    const ids = [...records.keys()].sort(compareMessageIds);
    const pages: Array<MessagePage & { readable: string[] }> = [];
    // Bound the query string even for 64-bit keys. Only the first readable batch includes the process thread.
    for (let offset = 0; offset < ids.length; offset += 60) {
      const batch = ids.slice(offset, offset + 60);
      const fetch = async (keys: string[]) => {
        const first = keys[0];
        if (type === 'run') {
          const { data } = await this.api.request<MessagePage>({
            url: 'workspaceRunDiscussion:list',
            method: 'get',
            params: {
              runId: first,
              ...(focusId && { focusId }),
              limit,
              ...(keys.length > 1 && { runIds: keys.join(',') }),
              ...(pages.length === 0 && { includeProcess: true }),
            },
            skipNotify: true,
          });
          return data;
        }
        return this.shipmentComments(keys, limit);
      };
      const load = async (keys: string[]) => {
        const response = await available(() => fetch(keys));
        if (!response) return;
        const sources = response.data.map((item) => {
          // Process comments have no vehicle owner. Their actions use the same accessible anchor as the read.
          if (keys.length === 1 || (type === 'run' && item.processNumber != null)) return keys[0];
          return String(type === 'run' ? item.runId : item.shipment_id);
        });
        if (sources.some((key) => !keys.includes(key))) return;
        return {
          readable: keys.map((id) => type + ':' + id),
          meta: response.meta,
          data: response.data.map((message, index) => {
            const id = sources[index];
            const label = records.get(id)?.label;
            return {
              ...message,
              ...(type === 'shipment' && { shipment_id: message.shipment_id ?? id }),
              runId: type === 'run' ? id : undefined,
              canDestroy: type === 'run' ? message.canDestroy === true : message.canDestroy,
              messageKey: type + ':' + message.id,
              source: message.processNumber ? 'Процесс №' + message.processNumber : label,
            };
          }),
        };
      };
      const page = await load(batch);
      if (page) pages.push(page);
      else if (batch.length > 1) {
        // The role may allow only the association resource or hide the foreign key.
        for (const id of batch) {
          const single = await load([id]);
          if (single) pages.push(single);
        }
      }
    }
    return pages;
  }

  private async findScope(origin: Entity, id: Id) {
    const runs = new Map<string, EntityRef>();
    const shipments = new Map<string, EntityRef>();
    const frontier: Array<{ type: Entity; id: Id }> = [];
    const resolved = new Set<string>();
    const collection = origin === 'run' ? 'transport_runs' : 'shipments';
    const result = await this.api
      .resource(collection)
      .get(
        { filterByTk: id, fields: origin === 'run' ? ['id', 'registration_number_input'] : ['id'] },
        { skipNotify: true },
      );
    add(origin, result.data.data);
    for (const current of frontier) {
      const anchor = String(current.id);
      if (resolved.has(current.type + ':' + anchor)) continue;
      if (current.type === 'run') {
        const group = await this.workspaceGroup(anchor);
        for (const vehicle of group?.vehicles ?? []) add('run', vehicle);
        if (group?.vehicles?.length && group.vehicles.every((vehicle) => Array.isArray(vehicle.shipmentIds))) {
          for (const vehicle of group.vehicles) {
            resolved.add('run:' + vehicle.id);
            for (const key of vehicle.shipmentIds) {
              resolved.add('shipment:' + key);
              const number = group.cardNumbers?.[key];
              shipments.set(key, { id: key, label: number == null ? 'Карточка ДТ' : 'Карточка ДТ №' + number });
            }
          }
          continue;
        }
      }
      // Standalone cards and roles without the workspace use NocoBase associations.
      const next = current.type === 'run' ? 'shipment' : 'run';
      const relation = current.type === 'run' ? 'transport_runs.shipments' : 'shipments.runs';
      const rows = await available(() =>
        this.api
          .resource(relation, current.id)
          .list(
            { paginate: false, fields: next === 'run' ? ['id', 'registration_number_input'] : ['id'], sort: ['id'] },
            { skipNotify: true },
          )
          .then(({ data }) => data.data as EntityRef[]),
      );
      for (const row of rows ?? []) add(next, row);
    }
    return { runs, shipments };

    function add(type: Entity, record: EntityRef) {
      const records = type === 'run' ? runs : shipments;
      const key = String(record.id);
      const plate = record.registration_number ?? record.registration_number_input;
      if (records.has(key) && !plate) return;
      if (!records.has(key)) frontier.push({ type, id: record.id });
      records.set(key, { id: record.id, label: type === 'run' ? (plate ? 'ТС ' + plate : 'ТС') : 'Карточка ДТ' });
    }
  }

  private async workspaceGroup(anchor: string) {
    return available(async () => {
      const response = await this.api.resource('logistics_work_items').list(
        {
          workspaceGroupByRun: true,
          workspaceProcessRunId: anchor,
          page: 1,
          pageSize: 1,
          fields: ['id', 'registration_number', 'shipment_number'],
        },
        { skipNotify: true },
      );
      const groups: DiscussionGroup[] = response.data.meta?.workspace?.trips ?? [];
      return groups.find((group) => group.runIds.includes(anchor));
    });
  }
}

export function compareMessageIds(first: Id, second: Id): number {
  return String(first).localeCompare(String(second), undefined, { numeric: true });
}

async function available<T>(fetch: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fetch();
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status !== 403 && status !== 404) throw error;
  }
}
