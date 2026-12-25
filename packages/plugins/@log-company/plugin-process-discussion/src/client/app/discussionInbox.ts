/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Application } from '@nocobase/client';

const created = 'ws:message:in-app-message:created';
const updated = 'ws:message:in-app-message:updated';
const channels = ['log_company_discussion_mentions', 'log_company_process_messages'];

interface Notice {
  id: string;
  userId: string | number;
  channelName: string;
  status: 'read' | 'unread';
  options: { discussionNotice?: string };
}

export function listenForDiscussionNotices({ apiClient, eventBus }: Pick<Application, 'apiClient' | 'eventBus'>) {
  const pending = new Map<string, { type: string; user: string; channel: string; token: string; role: string }>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    if (!timer && pending.size) timer = setTimeout(deliver, 20);
  }

  async function deliver() {
    // Keep bulk read updates within the native inbox page size.
    const batch = new Map([...pending].slice(0, 20));
    try {
      const { token, role } = apiClient.auth;
      const ids = [...batch].filter(([, item]) => item.token === token && item.role === role).map(([id]) => id);
      if (!ids.length) return;
      const { data } = await apiClient.request<{ data: { messages: Notice[] } }>({
        url: 'myInAppMessages:list',
        method: 'get',
        params: { filter: { id: { $in: ids } } },
        skipNotify: true,
        timeout: 10000,
      });
      if (token !== apiClient.auth.token || role !== apiClient.auth.role) return;
      for (const row of data.data.messages) {
        const item = batch.get(row.id);
        if (!item || pending.get(row.id) !== item || !ids.includes(row.id)) continue;
        if (
          item.user !== String(row.userId) ||
          item.channel !== row.channelName ||
          !row.options ||
          row.options.discussionNotice
        )
          continue;
        eventBus.dispatchEvent(new CustomEvent(row.status === 'read' ? updated : item.type, { detail: row }));
      }
    } catch {
      console.warn('Не удалось проверить уведомления обсуждений. Обновите список уведомлений.');
    } finally {
      for (const [id, item] of batch) {
        if (pending.get(id) === item) pending.delete(id);
      }
      timer = undefined;
      schedule();
    }
  }

  // Capture before Inbox caches the raw event. Only the reader's list response has an authorized URL.
  function receive(event: Event) {
    if (!(event instanceof CustomEvent)) return;
    const notice: Notice = event.detail;
    if (!channels.includes(notice?.channelName)) return;
    pending.delete(notice.id);
    if (!notice.options?.discussionNotice) return;
    event.stopImmediatePropagation();
    const { token, role } = apiClient.auth;
    if (!token || typeof notice.id !== 'string' || !notice.id) return;
    pending.set(notice.id, { type: event.type, user: String(notice.userId), channel: notice.channelName, token, role });
    schedule();
  }

  for (const type of [created, updated]) eventBus.addEventListener(type, receive, true);
  return () => {
    for (const type of [created, updated]) eventBus.removeEventListener(type, receive, true);
    clearTimeout(timer);
    pending.clear();
  };
}
