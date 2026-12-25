/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { Zip, ZipPassThrough } from 'fflate';
import type { ChatMessage, ChatAttachment } from '../model/types';
import { CHAT_LIMITS } from '../../../../shared/chatLimits';
import { unwrapResponse } from './apiResponse';

export async function uploadChatAttachments(
  api: APIClient,
  chatId: string,
  text: string,
  files: File[],
  replyToMessageId?: string,
): Promise<ChatMessage> {
  const data = new FormData();
  data.append('chatId', chatId);
  data.append('text', text);
  if (replyToMessageId) data.append('replyToMessageId', replyToMessageId);
  files.forEach((file) => data.append('files', file, file.name));
  return unwrapResponse<ChatMessage>(await api.request({ url: 'chatAttachments:upload', method: 'post', data }));
}

export async function loadChatAttachment(
  api: APIClient,
  attachmentId: string,
  preview = false,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await api.request({
    url: preview ? 'chatAttachments:preview' : 'chatAttachments:download',
    method: 'get',
    params: { attachmentId },
    responseType: 'blob',
    signal,
  });
  if (!(response.data instanceof Blob)) {
    throw new Error('Attachment response is not a binary object.');
  }
  return response.data;
}

export function saveBlob(blob: Blob, fileName: string) {
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
  }
}

function archiveName(name: string, used: Set<string>) {
  const clean =
    name
      .normalize('NFKC')
      .replace(/[^\p{L}\p{N}._ ()-]/gu, '_')
      .replace(/^[. ]+|[. ]+$/g, '')
      .replace(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i, '_$&') || 'Файл';
  const dot = clean.lastIndexOf('.');
  const stem = dot < 0 ? clean : clean.slice(0, dot);
  const ext = dot < 0 ? '' : clean.slice(dot);
  let candidate = clean;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export async function downloadChatAttachments(api: APIClient, files: ChatAttachment[]) {
  if (!files.length) return;
  if (files.length === 1) {
    const [file] = files;
    saveBlob(await loadChatAttachment(api, file.id), file.fileName);
    return;
  }
  const used = new Set<string>();
  const chunks: Blob[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(new Blob([data]));
  });
  let bytes = 0;
  for (const file of files) {
    const blob = await loadChatAttachment(api, file.id);
    bytes += blob.size;
    if (bytes > CHAT_LIMITS.maximumSelectionBytes || blob.size !== file.size)
      throw new Error('Invalid attachment size');
    const entry = new ZipPassThrough(archiveName(file.fileName, used));
    zip.add(entry);
    entry.push(new Uint8Array(await blob.arrayBuffer()), true);
  }
  zip.end();
  saveBlob(new Blob(chunks, { type: 'application/zip' }), 'Вложения.zip');
}
