/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { useEffect, useState } from 'react';

interface Preview {
  version: string;
}
interface Target {
  runId: string;
  processNumber: number;
}

function status(error: unknown) {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

export interface ForwardItem {
  messageId: string;
  attachmentIds?: string[];
  textOnly?: true;
}
export type Content = 'text' | 'files' | 'both';
export function useProcessForward(chatId: string, items: ForwardItem[], content: Content, requestId: string) {
  const api = useAPIClient();
  const [preview, setPreview] = useState<Preview>();
  const [target, setTarget] = useState<Target>();
  const [query, setQuery] = useState('');
  const [choices, setChoices] = useState<Target[]>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const selection = JSON.stringify(items);
  const number = query.trim().replace(/^№\s*/, '');
  const invalid = !!number && (!/^[1-9]\d{0,9}$/.test(number) || Number(number) > 2147483647);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await api.request<{ data: Preview }>({
          url: 'processForwards:preview',
          method: 'post',
          data: { chatId, items: JSON.parse(selection) },
          skipNotify: true,
          signal,
        });
        if (!signal.aborted) setPreview(response.data.data);
      } catch {
        if (!signal.aborted) setError('Проверьте доступ к выбранным сообщениям и файлам.');
      }
    }
    load();
    return () => controller.abort();
  }, [api, chatId, selection, revision]);

  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await api.request<{ data: { items: Target[] } }>({
          url: 'processForwards:destinations',
          method: 'get',
          params: { query: number, content },
          skipNotify: true,
          signal,
        });
        if (!signal.aborted) setChoices(response.data.data.items);
      } catch {
        if (!signal.aborted) setError('Не удалось загрузить список процессов.');
      }
    }
    const timer = window.setTimeout(load, number ? 250 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [api, number, invalid, content, revision]);

  function search(value: string) {
    if (value.trim().replace(/^№\s*/, '') !== number) {
      setTarget(undefined);
      setChoices(undefined);
    }
    setQuery(value);
  }

  function retry() {
    setError('');
    setTarget(undefined);
    setPreview(undefined);
    setChoices(undefined);
    setRevision((current) => current + 1);
  }

  async function send() {
    if (!preview || !target || error) return;
    try {
      await api.request({
        url: 'processForwards:send',
        method: 'post',
        skipNotify: true,
        data: { chatId, items, ...target, version: preview.version, requestId },
      });
      return target.processNumber;
    } catch (reason) {
      const code = status(reason);
      if (code === 409) setError('Сообщения или процесс изменились. Проверьте пересылку заново.');
      else if (code === 403) setError('Сообщения или обсуждение процесса больше недоступны.');
      else throw reason;
    }
  }

  return { query, search, choices, target, setTarget, preview, invalid, error, retry, send };
}
