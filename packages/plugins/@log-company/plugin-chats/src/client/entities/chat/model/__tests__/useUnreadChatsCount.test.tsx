/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_LIMITS } from '../../../../../shared/chatLimits';
import { dispatchChatRefresh } from '../../lib/chatEvents';
import { useUnreadChatsCount } from '../useUnreadChatsCount';

const { api, session } = vi.hoisted(() => ({
  api: { request: vi.fn(), auth: { token: '' } },
  session: { user: null as { id: string } | null },
}));

vi.mock('@nocobase/client', () => ({
  useAPIClient: () => api,
  useCurrentUserContext: () => ({ data: { data: session.user } }),
}));

describe('useUnreadChatsCount', () => {
  afterEach(() => {
    vi.useRealTimers();
    api.request.mockReset();
    api.auth.token = '';
    session.user = null;
  });

  it.each([
    { event: false, unsubscribe: false, requests: 1, count: 4 },
    { event: true, unsubscribe: false, requests: 2, count: 1 },
    { event: true, unsubscribe: true, requests: 1, count: 0 },
  ])(
    'handles a slow badge request with event=$event, unsubscribe=$unsubscribe',
    async ({ event, unsubscribe, requests, count }) => {
      vi.useFakeTimers();
      api.auth.token = 'first';
      session.user = { id: '1' };
      let finish: ((response: unknown) => void) | undefined;
      api.request
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve;
          }),
        )
        .mockResolvedValue({ data: { data: { count: 1 } } });
      const { result, unmount } = renderHook(useUnreadChatsCount);
      await vi.advanceTimersByTimeAsync(CHAT_LIMITS.pollingIntervalMilliseconds);
      if (event) {
        dispatchChatRefresh();
        dispatchChatRefresh();
      }
      expect(api.request).toHaveBeenCalledOnce();
      if (unsubscribe) unmount();
      await act(async () => finish?.({ data: { data: { count: 4 } } }));
      expect(api.request).toHaveBeenCalledTimes(requests);
      expect(result.current.unreadCount).toBe(count);
      if (!unsubscribe) unmount();
    },
  );

  it('only polls for the signed-in user and forgets the count on sign-out', async () => {
    vi.useFakeTimers();
    api.request.mockResolvedValue({ data: { data: { count: 4 } } });
    const { result, rerender, unmount } = renderHook(useUnreadChatsCount);
    dispatchChatRefresh();
    await vi.advanceTimersByTimeAsync(CHAT_LIMITS.pollingIntervalMilliseconds);
    await expect(result.current.refresh()).resolves.toBe(false);
    expect(api.request).not.toHaveBeenCalled();
    api.auth.token = 'first';
    rerender();
    expect(api.request).not.toHaveBeenCalled();

    session.user = { id: '1' };
    rerender();
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.unreadCount).toBe(4);
    expect(api.request).toHaveBeenCalledTimes(1);

    api.auth.token = '';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CHAT_LIMITS.pollingIntervalMilliseconds);
    });
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(result.current.unreadCount).toBe(0);

    session.user = null;
    rerender();
    dispatchChatRefresh();
    await vi.advanceTimersByTimeAsync(CHAT_LIMITS.pollingIntervalMilliseconds);
    expect(api.request).toHaveBeenCalledTimes(1);
    expect(result.current.unreadCount).toBe(0);

    api.auth.token = 'next';
    session.user = { id: '2' };
    api.request.mockResolvedValue({ data: { data: { count: 1 } } });
    rerender();
    expect(result.current.unreadCount).toBe(0);
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.unreadCount).toBe(1);
    unmount();
  });
});
