/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CHAT_LIMITS } from '../../../../shared/chatLimits';

export const CHAT_REFRESH_EVENT = 'log-company:chats-refresh';

export function dispatchChatRefresh(): void {
  window.dispatchEvent(new Event(CHAT_REFRESH_EVENT));
}

export function subscribeToChatPoll(refresh: () => void, poll?: () => void): () => void {
  const refreshWhenVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  const interval = window.setInterval(poll ?? refreshWhenVisible, CHAT_LIMITS.pollingIntervalMilliseconds);
  document.addEventListener('visibilitychange', refreshWhenVisible);
  return () => {
    window.clearInterval(interval);
    document.removeEventListener('visibilitychange', refreshWhenVisible);
  };
}

export function subscribeToChatRefresh(refresh: () => void, poll = refresh): () => void {
  const stopPolling = subscribeToChatPoll(refresh, poll);
  window.addEventListener(CHAT_REFRESH_EVENT, refresh);
  return () => {
    stopPolling();
    window.removeEventListener(CHAT_REFRESH_EVENT, refresh);
  };
}
