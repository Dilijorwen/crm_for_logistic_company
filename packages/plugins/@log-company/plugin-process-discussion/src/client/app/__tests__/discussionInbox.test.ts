/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { PluginProcessDiscussionClient } from '../plugin';

vi.mock('@nocobase/client', () => ({ Plugin: class {} }));
vi.mock('../../widgets/process-discussion', () => ({ default: {} }));

const created = 'ws:message:in-app-message:created';
const updated = 'ws:message:in-app-message:updated';
const mention = {
  id: 'notice-1',
  channelName: 'log_company_discussion_mentions',
  userId: 7,
  status: 'unread',
  content: 'Вас упомянули в обсуждении',
  options: { discussionNotice: 'request-id' },
};
const linked = { ...mention, userId: '7', options: { url: '/admin/discussion' } };
const response = (...messages: unknown[]) => ({ data: { data: { messages } } });

async function setup() {
  vi.useFakeTimers();
  const eventBus = new EventTarget();
  const apiClient = { auth: { token: 'current', role: 'reader' }, request: vi.fn() };
  const inbox = vi.fn();
  for (const type of [created, updated]) {
    eventBus.addEventListener(type, (event) => {
      if (event instanceof CustomEvent) inbox(event.type, event.detail);
    });
  }
  const plugin = Object.assign(Object.create(PluginProcessDiscussionClient.prototype), {
    app: { apiClient, eventBus },
    flowEngine: { registerModels: vi.fn() },
  }) as PluginProcessDiscussionClient;
  await plugin.load();
  const send = (type: string, detail: unknown) => eventBus.dispatchEvent(new CustomEvent(type, { detail }));
  return { ...apiClient, plugin, inbox, send };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('live discussion notifications', () => {
  it('delivers only the current reader’s confirmed links and neutral notices in one lookup', async () => {
    const { inbox, request, send } = await setup();
    const assigned = { ...mention, id: 'notice-2', channelName: 'log_company_process_messages' };
    const neutral = { ...assigned, status: 'read', options: {} };
    request.mockResolvedValue(response(linked, neutral));
    send(created, mention);
    send(updated, assigned);
    expect(inbox).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'myInAppMessages:list',
        params: expect.objectContaining({ filter: { id: { $in: [mention.id, assigned.id] } } }),
      }),
    );
    expect(inbox.mock.calls).toEqual([
      [created, linked],
      [updated, neutral],
    ]);
  });

  it('does not show a missing, foreign, mismatched or still undecorated record', async () => {
    const { inbox, request, send } = await setup();
    const invalid = [
      [],
      [mention],
      [{ ...linked, id: 'foreign' }],
      [{ ...linked, userId: 8 }],
      [{ ...linked, channelName: 'other' }],
    ];
    for (const rows of invalid) {
      request.mockResolvedValueOnce(response(...rows));
      send(created, mention);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(inbox).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(invalid.length);
  });

  it('coalesces repeated read updates without losing records beyond the first inbox page', async () => {
    const { inbox, request, send } = await setup();
    const notices = Array.from({ length: 23 }, (_, index) => ({ ...linked, id: String(index), status: 'read' }));
    request
      .mockResolvedValueOnce(response(...notices.slice(0, 20)))
      .mockResolvedValueOnce(response(...notices.slice(20)));
    for (const { id } of notices) {
      send(created, { ...mention, id });
      send(updated, { ...mention, id, status: 'read' });
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(request).toHaveBeenCalledTimes(2);
    expect(inbox.mock.calls).toEqual(notices.map((row) => [updated, row]));
  });

  it('preserves a read update arriving during a slow lookup and skips a stale popup', async () => {
    const { inbox, request, send } = await setup();
    let finish!: (value: unknown) => void;
    const read = { ...linked, status: 'read' };
    request.mockReturnValueOnce(new Promise((resolve) => (finish = resolve))).mockResolvedValue(response(read));
    send(created, mention);
    await vi.advanceTimersByTimeAsync(100);
    send(updated, { ...mention, status: 'read' });
    finish(response(linked));
    await vi.advanceTimersByTimeAsync(100);
    expect(inbox.mock.calls).toEqual([[updated, read]]);
    send(created, mention);
    await vi.advanceTimersByTimeAsync(100);
    expect(inbox.mock.calls).toEqual([
      [updated, read],
      [updated, read],
    ]);
  });

  it.each(['role', 'token', 'unload'] as const)('discards a late response after a change of %s', async (change) => {
    const { auth, request, send, plugin, inbox } = await setup();
    let finish!: (value: unknown) => void;
    request.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    send(created, mention);
    await vi.advanceTimersByTimeAsync(100);
    if (change === 'unload') await plugin.unload();
    else auth[change] = 'changed';
    finish(response(linked));
    await vi.advanceTimersByTimeAsync(100);
    expect(inbox).not.toHaveBeenCalled();
  });

  it('leaves other channels and decorated events alone and makes no unauthenticated request', async () => {
    const { auth, request, send, inbox } = await setup();
    const other = { ...mention, channelName: 'other' };
    send(created, other);
    send(updated, linked);
    auth.token = '';
    send(created, mention);
    await vi.advanceTimersByTimeAsync(100);
    expect(request).not.toHaveBeenCalled();
    expect(inbox.mock.calls).toEqual([
      [created, other],
      [updated, linked],
    ]);
  });

  it('reports a failed lookup without leaking the payload and resumes delivery', async () => {
    const { request, send, inbox } = await setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    request.mockRejectedValueOnce(new Error('private data')).mockResolvedValueOnce(response(linked));
    send(created, mention);
    await vi.advanceTimersByTimeAsync(100);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.not.stringContaining('private data'));
    send(created, mention);
    await vi.advanceTimersByTimeAsync(100);
    expect(inbox.mock.calls).toEqual([[created, linked]]);
  });
});
