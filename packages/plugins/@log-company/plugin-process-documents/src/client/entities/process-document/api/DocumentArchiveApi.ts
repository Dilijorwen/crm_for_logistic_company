/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import type { ArchiveContents, ArchiveDownloadRequest, ArchiveTarget } from '../../../../contracts/documentArchive';
import type { DocumentIdentifier } from '../../../../contracts/processDocuments';
import { getDocumentErrorText } from '../lib/errorText';

export type DocumentDownloadSource =
  | { source: 'document'; documentId: DocumentIdentifier; draftToken?: string }
  | { source: 'permit'; companyId: DocumentIdentifier; permitId: DocumentIdentifier; attachmentId: DocumentIdentifier }
  | {
      source: 'contract';
      companyId: DocumentIdentifier;
      contractId: DocumentIdentifier;
      attachmentId: DocumentIdentifier;
    }
  | { source: 'attachment'; collection: string; recordId: DocumentIdentifier; attachmentId: DocumentIdentifier };

interface DownloadStatus {
  status: 'pending' | 'started' | 'done' | 'failed';
  skipped: number;
  message?: string;
}

type Notice = (text: string) => void;

export class DocumentArchiveApi {
  constructor(private readonly client: APIClient) {}

  async contents(target: ArchiveTarget, signal: AbortSignal): Promise<ArchiveContents> {
    const { data } = await this.client.request<{ data: ArchiveContents } | ArchiveContents>({
      url: 'processDocuments:archiveContents',
      method: 'post',
      data: target,
      signal,
    });
    if (!data || typeof data !== 'object') throw new Error('Не удалось получить состав папки.');
    const result = 'data' in data ? data.data : data;
    if (result?.root?.kind !== 'folder' || !Array.isArray(result.root.children) || !result.filename) {
      throw new Error('Не удалось получить состав папки.');
    }
    return result;
  }

  download(request: ArchiveDownloadRequest, signal: AbortSignal, failed: Notice, warning: Notice) {
    return this.prepare('prepareArchive', request, failed, warning, signal);
  }

  downloadFile(request: DocumentDownloadSource, failed: Notice) {
    return this.prepare('prepareDownload', request, failed, failed);
  }

  private async prepare(
    action: 'prepareArchive' | 'prepareDownload',
    request: ArchiveDownloadRequest | DocumentDownloadSource,
    failed: Notice,
    warning: Notice,
    signal?: AbortSignal,
  ) {
    const { data } = await this.client.request<{ data: { ticket: string } }>({
      url: 'processDocuments:' + action,
      method: 'post',
      data: request,
      signal,
    });
    if (signal?.aborted) return;
    const ticket = data?.data?.ticket;
    if (!ticket || !/^[a-zA-Z0-9_-]{43}$/.test(ticket)) throw new Error('Сервер не подтвердил скачивание.');
    const url = new URL(this.client.axios.getUri({ url: 'processDocuments:downloadArchive' }), location.href);
    if (url.origin !== location.origin) throw new Error('Скачивание доступно с адреса CRM.');
    submitDownload(this.client, url.href, ticket, failed, warning);
  }
}

// A native attachment goes to the browser's download manager. Only errors navigate
// the hidden frame. Never put a session token or an archive ticket in the URL.
function submitDownload(client: APIClient, url: string, ticket: string, failed: Notice, warning: Notice) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.name = 'archive-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
  frame.title = 'Скачивание';
  const form = document.createElement('form');
  form.method = 'post';
  form.action = url;
  form.target = frame.name;
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'ticket';
  input.value = ticket;
  form.append(input);
  const unavailable = 'Не удалось проверить результат скачивания. Проверьте загрузки браузера.';
  let stopped = false;
  let timeout: number;
  let retries = 0;
  function finish() {
    stopped = true;
    window.clearTimeout(timeout);
    frame.remove();
  }

  // The dialog can close while the server is still preparing the response.
  // Removing the frame before the headers arrive silently cancels the download.
  async function checkStatus() {
    if (stopped || !frame.isConnected) return;
    let result: DownloadStatus;
    try {
      const { data } = await client.request<{ data: DownloadStatus }>({
        url: 'processDocuments:downloadStatus',
        method: 'post',
        data: { ticket },
        skipNotify: true,
      });
      if (stopped) return;
      result = data.data;
      if (!['pending', 'started', 'done', 'failed'].includes(result?.status)) throw new Error(unavailable);
      retries = 0;
    } catch {
      if (stopped) return;
      if (++retries < 3) {
        timeout = window.setTimeout(checkStatus, 5000);
      } else {
        // Status is unavailable, but a large archive may still be preparing its first headers.
        timeout = window.setTimeout(finish, 15 * 60 * 1000);
        warning(unavailable);
      }
      return;
    }
    if (result.status === 'failed') {
      finish();
      failed(result.message || 'Не удалось завершить скачивание.');
    } else if (result.status === 'done') {
      if (result.skipped > 0) warning(result.message || 'Пропущено файлов при скачивании — ' + result.skipped);
      // Allow the native download manager time to accept the attachment.
      timeout = window.setTimeout(finish, 30000);
    } else {
      timeout = window.setTimeout(checkStatus, result.status === 'pending' ? 2000 : 5000);
    }
  }
  frame.onload = () => {
    const doc = frame.contentDocument;
    if (stopped || doc?.URL === 'about:blank') return;
    const fallback = 'Не удалось скачать файл. Обновите список и повторите скачивание.';
    let message = fallback;
    try {
      const data: unknown = JSON.parse(doc?.body?.textContent ?? '');
      message = getDocumentErrorText({ response: { data } }, fallback);
    } catch {
      // An upstream proxy may respond with HTML.
    }
    finish();
    failed(message);
  };
  document.body.append(frame, form);
  try {
    form.submit();
    timeout = window.setTimeout(checkStatus, 1000);
  } catch (error) {
    finish();
    throw error;
  } finally {
    form.remove();
  }
}
