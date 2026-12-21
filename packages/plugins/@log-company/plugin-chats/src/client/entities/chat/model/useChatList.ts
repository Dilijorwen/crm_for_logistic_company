/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { listChats } from '../api/chatsApi';
import type { ChatListItem } from './types';
import { subscribeToChatRefresh } from '../lib/chatEvents';

export function useChatList() {
  const api = useAPIClient();
  const [items, setItems] = useState<ChatListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const requestId = useRef(0);
  const refreshing = useRef(false);

  const refresh = useCallback(async () => {
    const currentRequest = ++requestId.current;
    refreshing.current = true;
    try {
      const nextItems = await listChats(api);
      if (requestId.current === currentRequest) {
        setItems(nextItems);
        setError(null);
      }
    } catch (requestError) {
      if (requestId.current === currentRequest) {
        setError(requestError);
      }
      return false;
    } finally {
      if (requestId.current === currentRequest) {
        refreshing.current = false;
        setLoading(false);
      }
    }
    return true;
  }, [api]);

  useEffect(() => {
    refresh();
    const unsubscribe = subscribeToChatRefresh(refresh, () => {
      if (!refreshing.current) refresh();
    });
    return () => {
      requestId.current += 1;
      unsubscribe();
    };
  }, [refresh]);

  return { items, loading, error, refresh };
}
