/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatMessages } from '../useChatMessages';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({ useAPIClient: () => api }));

function page(latest: number, count: number, nextCursor: string | null = null) {
  const items = Array.from({ length: count }, (_, index) => ({
    id: String(latest - index),
    createdAt: new Date(latest - index).toISOString(),
  }));
  return { data: { items, nextCursor } };
}

const readRequests = () => api.request.mock.calls.filter(([request]) => request.url === 'chatMessages:markRead');

beforeEach(() => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  api.request.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useChatMessages', () => {
  it('sends the original message id with both text and multipart replies', async () => {
    api.request
      .mockResolvedValueOnce(page(1, 1))
      .mockResolvedValueOnce({})
      .mockResolvedValue({ data: page(2, 1).data.items[0] });
    const { result } = renderHook(() => useChatMessages('100'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => result.current.send('Ответ', [], '1'));
    expect(api.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: 'chatMessages:send',
        data: { chatId: '100', text: 'Ответ', replyToMessageId: '1' },
      }),
    );
    await act(async () => result.current.send('', [new File(['test'], 'test.txt')], '1'));
    const upload = api.request.mock.calls.at(-1)?.[0];
    expect(upload.url).toBe('chatAttachments:upload');
    expect(upload.data.get('replyToMessageId')).toBe('1');
  });
  it('sorts equal dates like the numeric server cursor without rounding large identifiers', async () => {
    const ids = ['10000000000000001', '10000000000000000', '9999999999999999', '10', '9'];
    const items = ids.map((id) => ({ id, createdAt: new Date(0).toISOString() }));
    api.request.mockResolvedValueOnce({ data: { items, nextCursor: null } }).mockResolvedValueOnce({});
    const { result } = renderHook(() => useChatMessages('100'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.messages.map(({ id }) => id)).toEqual([...ids].reverse());
  });

  it('keeps a confirmed deletion when an earlier request returns the old text and attachments', async () => {
    const item = { ...page(1, 1).data.items[0], text: 'Текст', attachments: [{ id: '5' }], canDelete: true };
    const response = { data: { items: [item], nextCursor: null } };
    api.request.mockResolvedValueOnce(response).mockResolvedValueOnce({});
    const { result } = renderHook(() => useChatMessages('100'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    let complete: ((value: typeof response) => void) | undefined;
    api.request
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      )
      .mockResolvedValueOnce({});
    const refresh = result.current.refreshLatest();
    await act(async () => result.current.remove('1'));
    await act(async () => {
      complete?.(response);
      await refresh;
    });
    expect(result.current.messages[0]).toMatchObject({
      deletedAt: expect.any(String),
      text: null,
      attachments: [],
      canDelete: false,
    });
  });

  it('retries a failed acknowledgement but does not rewrite it on every poll', async () => {
    api.request.mockResolvedValueOnce(page(8, 1)).mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useChatMessages('100'));
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    api.request.mockResolvedValueOnce(page(8, 1)).mockResolvedValueOnce({});
    await act(async () => {
      await result.current.refreshLatest();
    });
    expect(result.current.error).toBeNull();
    api.request.mockResolvedValueOnce(page(8, 1));
    await act(async () => {
      await result.current.refreshLatest();
    });
    expect(readRequests()).toHaveLength(2);
    api.request.mockResolvedValueOnce(page(9, 2)).mockResolvedValueOnce({});
    await act(async () => {
      await result.current.refreshLatest();
    });
    expect(readRequests().at(-1)?.[0].data).toEqual({ chatId: '100', messageId: '9' });
  });

  it('loads the whole gap on visibility change before marking the newest received message read', async () => {
    api.request.mockResolvedValueOnce(page(50, 50, 'older')).mockResolvedValueOnce({});
    const { result } = renderHook(() => useChatMessages('100'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let complete!: (result: ReturnType<typeof page>) => void;
    const second = new Promise((resolve) => {
      complete = resolve;
    });
    api.request
      .mockResolvedValueOnce(page(101, 50, 'gap'))
      .mockReturnValueOnce(second)
      .mockResolvedValueOnce({});
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(readRequests()).toHaveLength(1);
    expect(api.request).toHaveBeenLastCalledWith(expect.objectContaining({ params: { chatId: '100', cursor: 'gap' } }));
    await act(async () => complete(page(51, 50, 'overlap')));
    expect(result.current.messages.map(({ id }) => id)).toEqual(Array.from({ length: 101 }, (_, i) => String(i + 1)));
    expect(readRequests().at(-1)?.[0].data).toEqual({ chatId: '100', messageId: '101' });
    api.request.mockResolvedValueOnce(page(0, 1));
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(api.request).toHaveBeenLastCalledWith(
      expect.objectContaining({ params: { chatId: '100', cursor: 'older' } }),
    );
  });

  it('does not replace a slow initial load with a poll or lose its history cursor', async () => {
    let complete!: (result: ReturnType<typeof page>) => void;
    api.request
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      )
      .mockResolvedValue(page(51, 50, 'poll'));
    const { result } = renderHook(() => useChatMessages('100'));
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => complete(page(50, 50, 'older')));
    expect(result.current.loading).toBe(false);
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.messages[0]?.id).toBe('1');
  });

  it('does not acknowledge a hidden tab or a partially failed refresh, and retries the gap', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    api.request.mockResolvedValueOnce(page(1, 1));
    const { result } = renderHook(() => useChatMessages('100'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(readRequests()).toHaveLength(0);

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    api.request.mockResolvedValueOnce(page(52, 50, 'gap')).mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await result.current.refreshLatest();
    });
    expect(readRequests()).toHaveLength(0);
    expect(result.current.error).toBeInstanceOf(Error);
    api.request
      .mockResolvedValueOnce(page(52, 50, 'gap'))
      .mockResolvedValueOnce(page(2, 2))
      .mockResolvedValueOnce({});
    await act(async () => {
      await result.current.refreshLatest();
    });
    expect(result.current.messages).toHaveLength(52);
    expect(readRequests()).toHaveLength(1);
  });
});
