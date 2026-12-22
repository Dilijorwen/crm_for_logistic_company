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
import { compareIdentifiers } from '../../../../shared/compareIdentifiers';
import { uploadChatAttachments } from '../api/attachmentsApi';
import { deleteChatMessage, listChatMessages, markChatAsRead, sendChatMessage } from '../api/messagesApi';
import { dispatchChatRefresh, subscribeToChatPoll } from '../lib/chatEvents';
import type { ChatMessage } from './types';

function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    // A poll started before a successful delete may still contain the text and files.
    if (!message.deletedAt && byId.get(message.id)?.deletedAt) continue;
    byId.set(message.id, message);
  }
  return Array.from(byId.values()).sort((left, right) => {
    const dateComparison = Date.parse(left.createdAt) - Date.parse(right.createdAt);
    return dateComparison || compareIdentifiers(left.id, right.id);
  });
}

export function useChatMessages(chatId: string | null) {
  const api = useAPIClient();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const requestId = useRef(0);
  const olderRequestId = useRef(0);
  const activeChatId = useRef(chatId);
  activeChatId.current = chatId;

  const latestId = useRef<string | null | undefined>(undefined);
  const acknowledgedId = useRef<string | null>(null);
  const refreshing = useRef(false);

  const refreshLatest = useCallback(async () => {
    if (!chatId || activeChatId.current !== chatId || refreshing.current) return false;
    const currentRequest = requestId.current;
    const previousId = latestId.current;
    const initial = previousId === undefined;
    refreshing.current = true;
    if (initial) setLoading(true);
    try {
      const first = await listChatMessages(api, chatId, null);
      const incoming = [...first.items];
      let page = first;
      const cursors = new Set<string>();
      while (!initial && page.nextCursor && !page.items.some(({ id }) => id === previousId)) {
        if (requestId.current !== currentRequest) return false;
        if (cursors.has(page.nextCursor)) throw new Error('Повтор курсора сообщений');
        cursors.add(page.nextCursor);
        page = await listChatMessages(api, chatId, page.nextCursor);
        incoming.push(...page.items);
      }
      if (requestId.current !== currentRequest) return false;
      const newestId = first.items[0]?.id ?? null;
      latestId.current = newestId;
      setMessages((current) => mergeMessages(current, incoming));
      if (initial) setNextCursor(first.nextCursor);
      setError(null);
      if (newestId && newestId !== acknowledgedId.current && document.visibilityState === 'visible') {
        await markChatAsRead(api, chatId, newestId);
        if (requestId.current !== currentRequest) return false;
        acknowledgedId.current = newestId;
        dispatchChatRefresh();
      }
      return true;
    } catch (requestError) {
      if (requestId.current === currentRequest) setError(requestError);
      return false;
    } finally {
      if (requestId.current === currentRequest) {
        refreshing.current = false;
        if (initial) setLoading(false);
      }
    }
  }, [api, chatId]);

  const loadOlder = useCallback(async () => {
    if (!chatId || !nextCursor || loadingOlder) return false;
    const currentRequest = requestId.current;
    const currentOlderRequest = olderRequestId.current + 1;
    olderRequestId.current = currentOlderRequest;
    setLoadingOlder(true);
    try {
      const page = await listChatMessages(api, chatId, nextCursor);
      if (requestId.current !== currentRequest || activeChatId.current !== chatId) {
        return false;
      }
      setMessages((current) => mergeMessages(current, page.items));
      setNextCursor(page.nextCursor);
      setError(null);
      return true;
    } catch (requestError) {
      if (requestId.current === currentRequest) {
        setError(requestError);
      }
      throw requestError;
    } finally {
      if (olderRequestId.current === currentOlderRequest) {
        setLoadingOlder(false);
      }
    }
  }, [api, chatId, loadingOlder, nextCursor]);

  const send = useCallback(
    async (text: string, files: File[], replyToMessageId?: string) => {
      if (!chatId) return;
      const message = files.length
        ? await uploadChatAttachments(api, chatId, text, files, replyToMessageId)
        : await sendChatMessage(api, chatId, text, replyToMessageId);
      if (activeChatId.current === chatId) {
        setMessages((current) => mergeMessages(current, [message]));
      }
      dispatchChatRefresh();
    },
    [api, chatId],
  );

  const remove = useCallback(
    async (messageId: string) => {
      await deleteChatMessage(api, messageId);
      setMessages((current) =>
        current.map((message) =>
          message.id === messageId
            ? {
                ...message,
                text: null,
                attachments: [],
                reply: null,
                forwardedFrom: null,
                deletedAt: new Date().toISOString(),
                canDelete: false,
              }
            : message,
        ),
      );
      dispatchChatRefresh();
    },
    [api],
  );

  useEffect(() => {
    latestId.current = undefined;
    acknowledgedId.current = null;
    refreshing.current = false;
    setMessages([]);
    setNextCursor(null);
    setLoading(false);
    setLoadingOlder(false);
    setError(null);
    refreshLatest();
    return () => {
      requestId.current += 1;
      olderRequestId.current += 1;
    };
  }, [refreshLatest]);

  useEffect(() => (chatId ? subscribeToChatPoll(refreshLatest) : undefined), [chatId, refreshLatest]);

  return {
    messages,
    loading,
    loadingOlder,
    hasOlder: Boolean(nextCursor),
    error,
    loadInitial: refreshLatest,
    refreshLatest,
    loadOlder,
    send,
    remove,
  };
}
