/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { isEmptyResourceKey } from '@log-company/plugin-process-governance/client';
import { asRecord } from '../../../../shared/processDiscussionAttachments';
import dayjs from 'dayjs';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  compareMessageIds,
  type WorkspaceDiscussionApi,
  type WorkspaceDiscussionMessage as DiscussionMessage,
} from '../../../entities/discussion';

const PAGE_SIZE = 50;
const POLL_INTERVAL = 15000;

export function discussionMessageKey(item: DiscussionMessage) {
  return item.messageKey ?? 'shipment:' + item.id;
}

function sortMessages(data: DiscussionMessage[]) {
  return [...data].sort((a, b) => {
    const timeDiff = dayjs(a.createdAt).valueOf() - dayjs(b.createdAt).valueOf();
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return compareMessageIds(a.id, b.id) || (a.messageKey ?? '').localeCompare(b.messageKey ?? '');
  });
}

export function getErrorText(error: unknown, fallback: string): string {
  const errorRecord = asRecord(error);
  const responseData = asRecord(asRecord(errorRecord.response).data);
  const errors = Array.isArray(responseData.errors) ? responseData.errors : [];
  return String(asRecord(errors[0]).message || errorRecord.message || fallback);
}

function useElementVisibility(ref: RefObject<HTMLElement>) {
  const [intersecting, setIntersecting] = useState(true);
  const [documentVisible, setDocumentVisible] = useState(
    typeof document === 'undefined' || document.visibilityState === 'visible',
  );

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setIntersecting(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  useEffect(() => {
    const handleVisibility = () => {
      setDocumentVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  return intersecting && documentVisible;
}

export function useDiscussionMessages(
  api: WorkspaceDiscussionApi,
  processKey: string | number | undefined,
  workspaceEntity?: 'run' | 'shipment',
  focusId?: string,
) {
  const activeRequest = useRef<symbol>();
  const loadedLimit = useRef(PAGE_SIZE);
  const containerRef = useRef<HTMLDivElement>(null);
  const visible = useElementVisibility(containerRef);
  const [items, setItems] = useState<DiscussionMessage[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingPrevious, setLoadingPrevious] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const marked = useRef(new Set<string>());
  useEffect(() => {
    const container = containerRef.current;
    if (!visible || !container || typeof IntersectionObserver === 'undefined') return;
    const unread = new Map<string, string>();
    for (const item of items) {
      if (item.runId != null && item.notificationId) unread.set(discussionMessageKey(item), item.notificationId);
    }
    const current = new Set(unread.values());
    for (const id of marked.current) if (!current.has(id)) marked.current.delete(id);
    if (!unread.size) return;
    const observer = new IntersectionObserver((entries) => {
      if (document.visibilityState !== 'visible') return;
      const ids: string[] = [];
      for (const entry of entries) {
        const key = entry.target.getAttribute('data-message');
        if (!entry.isIntersecting || !key || !container.contains(entry.target)) continue;
        const id = unread.get(key);
        if (!id || marked.current.has(id)) continue;
        marked.current.add(id);
        observer.unobserve(entry.target);
        ids.push(id);
      }
      // A failed update stays unread on the server and is retried on the next visible poll.
      if (ids.length)
        api.markNotificationsRead(ids).catch(() => {
          for (const id of ids) marked.current.delete(id);
        });
    });
    container.querySelectorAll<HTMLElement>('[data-message]').forEach((element) => {
      if (unread.has(element.dataset.message ?? '')) observer.observe(element);
    });
    return () => observer.disconnect();
  }, [api, items, visible]);

  const loadLatest = useCallback(
    async (reason: 'initial' | 'previous' | 'poll' | 'send' | 'delete') => {
      if (isEmptyResourceKey(processKey) || (reason === 'poll' && activeRequest.current)) {
        return false;
      }
      const request = Symbol();
      activeRequest.current = request;
      const limit = loadedLimit.current + (reason === 'previous' ? PAGE_SIZE : 0);
      setLoading(reason === 'initial');
      setLoadingPrevious(reason === 'previous');
      try {
        const result = workspaceEntity
          ? await api.list(workspaceEntity, processKey, 1, limit, focusId)
          : await api.shipmentComments([processKey], limit);
        if (activeRequest.current !== request) return false;
        loadedLimit.current = limit;
        setItems(sortMessages(result.data));
        setTotalCount(result.meta?.count ?? result.data.length);
        setError(
          focusId && !result.data.some((item) => item.messageKey === workspaceEntity + ':' + focusId)
            ? 'Исходное сообщение недоступно.'
            : null,
        );
        return true;
      } catch (err) {
        if (activeRequest.current !== request) return false;
        if (workspaceEntity && reason !== 'previous') {
          loadedLimit.current = PAGE_SIZE;
          setItems([]);
          setTotalCount(0);
        }
        setError(getErrorText(err, 'Не удалось загрузить обсуждение.'));
        return false;
      } finally {
        if (activeRequest.current === request) {
          activeRequest.current = undefined;
          setLoading(false);
          setLoadingPrevious(false);
        }
      }
    },
    [api, processKey, workspaceEntity, focusId],
  );

  useEffect(() => {
    loadedLimit.current = PAGE_SIZE;
    setItems([]);
    setTotalCount(0);
    setLoading(false);
    setLoadingPrevious(false);
    setError(null);
    loadLatest('initial');
    return () => {
      activeRequest.current = undefined;
    };
  }, [loadLatest]);

  useEffect(() => {
    if (isEmptyResourceKey(processKey) || !visible) {
      return;
    }
    const timer = window.setInterval(() => loadLatest('poll'), POLL_INTERVAL);
    return () => window.clearInterval(timer);
  }, [loadLatest, processKey, visible]);

  function removeFromList(comment: DiscussionMessage) {
    const key = discussionMessageKey(comment);
    setItems((previous) => previous.filter((item) => discussionMessageKey(item) !== key));
  }

  return {
    containerRef,
    items,
    hasMore: totalCount > items.length,
    loading,
    loadingPrevious,
    error,
    setError,
    loadLatest,
    removeFromList,
  };
}
