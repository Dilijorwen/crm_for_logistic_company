/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient, useCurrentUserContext, type APIClient } from '@nocobase/client';
import { useMemo, useSyncExternalStore } from 'react';
import { CHAT_LIMITS } from '../../../../shared/chatLimits';
import { getUnreadChatsCount } from '../api/chatsApi';
import { CHAT_REFRESH_EVENT } from '../lib/chatEvents';
import { UnreadChatsCountStore, type UnreadChatsCountSnapshot } from './unreadChatsCountStore';

const storesByApiClient = new WeakMap<APIClient, { userId: string; store: UnreadChatsCountStore }>();
const guestSnapshot: UnreadChatsCountSnapshot = { unreadCount: 0, error: null };
const getGuestSnapshot = () => guestSnapshot;
const subscribeGuest = () => () => undefined;
const skipRefresh = () => Promise.resolve(false);

function attachBrowserPolling(refresh: () => void): () => void {
  const refreshWhenVisible = () => {
    if (document.visibilityState === 'visible') {
      refresh();
    }
  };
  const interval = window.setInterval(refresh, CHAT_LIMITS.pollingIntervalMilliseconds);
  window.addEventListener(CHAT_REFRESH_EVENT, refresh);
  document.addEventListener('visibilitychange', refreshWhenVisible);

  return () => {
    window.clearInterval(interval);
    window.removeEventListener(CHAT_REFRESH_EVENT, refresh);
    document.removeEventListener('visibilitychange', refreshWhenVisible);
  };
}

function getUnreadChatsCountStore(api: APIClient, userId: string): UnreadChatsCountStore {
  const existingStore = storesByApiClient.get(api);
  if (existingStore?.userId === userId) {
    return existingStore.store;
  }
  const store = new UnreadChatsCountStore(
    () => (api.auth.token ? getUnreadChatsCount(api) : Promise.resolve(0)),
    attachBrowserPolling,
  );
  storesByApiClient.set(api, { userId, store });
  return store;
}

export function useUnreadChatsCount() {
  const api = useAPIClient();
  const user = useCurrentUserContext()?.data?.data;
  const userId = api.auth.token && user?.id != null ? String(user.id) : null;
  const store = useMemo(() => (userId ? getUnreadChatsCountStore(api, userId) : null), [api, userId]);
  const getSnapshot = store?.getSnapshot ?? getGuestSnapshot;
  const snapshot = useSyncExternalStore(store?.subscribe ?? subscribeGuest, getSnapshot, getSnapshot);

  return { ...snapshot, refresh: store?.refresh ?? skipRefresh };
}
