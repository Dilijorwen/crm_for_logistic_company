/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_LIMITS } from '../../../../../shared/chatLimits';
import { dispatchChatRefresh } from '../../lib/chatEvents';
import { useChatList } from '../useChatList';
import { useChatMessages } from '../useChatMessages';
import { useChatUsers } from '../useChatUsers';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({ useAPIClient: () => api }));

const tick = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(CHAT_LIMITS.pollingIntervalMilliseconds);
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  api.request.mockReset();
});

describe('chat refresh', () => {
  it('only polls an open history on visible tabs and ignores list refresh events', async () => {
    api.request.mockResolvedValue({ data: { items: [], nextCursor: null } });
    const { rerender } = renderHook((id: string | null) => useChatMessages(id), {
      initialProps: '100' as string | null,
    });
    await tick();
    expect(api.request).toHaveBeenCalledTimes(2);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await tick();
    dispatchChatRefresh();
    expect(api.request).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(api.request).toHaveBeenCalledTimes(3);
    rerender(null);
    await tick();
    expect(api.request).toHaveBeenCalledTimes(3);
  });

  it('lets a slow list load finish, reacts to chat events and releases listeners after unmount', async () => {
    let finish: ((response: unknown) => void) | undefined;
    api.request.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result, unmount } = renderHook(useChatList);
    await tick();
    expect(api.request).toHaveBeenCalledOnce();
    await act(async () => finish?.({ data: [{ id: '1' }] }));
    expect(result.current.items[0].id).toBe('1');
    api.request.mockResolvedValue({ data: [{ id: '2' }] });
    await act(async () => dispatchChatRefresh());
    expect(result.current.items[0].id).toBe('2');
    await tick();
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(api.request).toHaveBeenCalledTimes(4);
    unmount();
    dispatchChatRefresh();
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    expect(api.request).toHaveBeenCalledTimes(4);
  });

  it('does not request users for a closed selector and drops a late search after closing', async () => {
    let finish: ((response: unknown) => void) | undefined;
    api.request.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result, rerender } = renderHook((open) => useChatUsers('', open), { initialProps: false });
    expect(api.request).not.toHaveBeenCalled();
    rerender(true);
    expect(api.request).toHaveBeenCalledOnce();
    rerender(false);
    await act(async () => finish?.({ data: [{ id: '1' }] }));
    expect(result.current.loading).toBe(false);
    expect(result.current.users).toEqual([]);
    api.request.mockResolvedValueOnce({ data: [{ id: '2' }] });
    await act(async () => rerender(true));
    expect(result.current.users).toEqual([{ id: '2' }]);
  });
});
