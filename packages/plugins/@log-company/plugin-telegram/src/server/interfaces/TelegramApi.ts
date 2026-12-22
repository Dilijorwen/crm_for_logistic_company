/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { IncomingFile } from '../application/ChatReplies';
import type { OutgoingFile } from '../application/ForwardNotifications';
import type { TelegramText } from '../domain/TelegramText';

const MAX_DOWNLOAD = 20 * 1024 * 1024;
const MAX_PHOTO = 10 * 1024 * 1024;
type Method = 'getMe' | 'getUpdates' | 'sendMessage' | 'sendPhoto' | 'sendDocument' | 'getFile';

export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

export class TelegramRequestError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds?: number,
  ) {
    super('Telegram request failed');
  }
}

export class InvalidMedia extends Error {}

function checkSize(value: unknown) {
  if (
    value !== undefined &&
    (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_DOWNLOAD)
  ) {
    throw new InvalidMedia();
  }
}

function area(photo: Record<string, unknown>) {
  return Number(photo.width) * Number(photo.height);
}

async function withTimeout<T>(
  parent: AbortSignal,
  timeout: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) abort();
  parent.addEventListener('abort', abort);
  const timer = setTimeout(abort, timeout);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', abort);
  }
}

export class TelegramApi {
  constructor(private readonly token: string) {}

  async request(method: Method, body: object, signal: AbortSignal) {
    const multipart = body instanceof FormData;
    const timeout = multipart ? 90_000 : method === 'getUpdates' ? 35_000 : 10_000;
    return withTimeout(signal, timeout, async (requestSignal) => {
      const response = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: 'POST',
        redirect: 'error',
        headers: multipart ? undefined : { 'Content-Type': 'application/json' },
        body: multipart ? body : JSON.stringify(body),
        signal: requestSignal,
      });
      const data = record(await response.json());
      if (!response.ok || data.ok !== true) {
        const retry = record(data.parameters).retry_after;
        throw new TelegramRequestError(
          typeof data.error_code === 'number' ? data.error_code : response.status,
          typeof retry === 'number' && Number.isSafeInteger(retry) && retry > 0 && retry <= 86400 ? retry : undefined,
        );
      }
      return data.result;
    });
  }

  async sendFile(telegramId: string, caption: TelegramText, file: OutgoingFile, signal: AbortSignal) {
    const content = new Blob([Uint8Array.from(file.bytes)], { type: file.mimeType });
    const photo = ['image/jpeg', 'image/png'].includes(file.mimeType) && file.bytes.byteLength <= MAX_PHOTO;
    const upload = (kind: 'photo' | 'document') => {
      const body = new FormData();
      body.set('chat_id', telegramId);
      body.set('caption', caption.text);
      body.set('caption_entities', JSON.stringify(caption.entities));
      body.set(kind, content, file.name);
      return this.request(kind === 'photo' ? 'sendPhoto' : 'sendDocument', body, signal);
    };
    try {
      return await upload(photo ? 'photo' : 'document');
    } catch (error) {
      // Telegram can reject photo dimensions. A definite 400 is safe to retry as a document.
      if (photo && error instanceof TelegramRequestError && error.status === 400) return upload('document');
      throw error;
    }
  }

  incoming(message: Record<string, unknown>, signal: AbortSignal): IncomingFile | undefined {
    const photo = Array.isArray(message.photo)
      ? message.photo.map(record).sort((a, b) => area(b) - area(a))[0]
      : undefined;
    const media = photo ?? record(message.document);
    const id = media.file_id;
    if (!id) return;
    if (typeof id !== 'string' || id.length > 1024) throw new InvalidMedia();
    checkSize(media.file_size);
    let name = typeof media.file_name === 'string' ? media.file_name : '';
    let mimeType = typeof media.mime_type === 'string' ? media.mime_type.split(';')[0].trim().toLowerCase() : '';
    if (photo) {
      name = 'Фото-' + message.message_id + '.jpg';
      mimeType = 'image/jpeg';
    }
    if (
      !name ||
      name.length > 180 ||
      name.includes('/') ||
      name.includes('\\') ||
      name.startsWith('.') ||
      name !== name.trim() ||
      Array.from(name).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    )
      throw new InvalidMedia();
    return { name, mimeType, download: () => this.download(id, media.file_size, signal) };
  }

  private async download(id: string, expected: unknown, signal: AbortSignal): Promise<Uint8Array> {
    const info = record(await this.request('getFile', { file_id: id }, signal));
    const path = info.file_path;
    if (typeof path !== 'string' || !/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(path))
      throw new InvalidMedia();
    checkSize(info.file_size);
    return withTimeout(signal, 90_000, async (requestSignal) => {
      const response = await fetch(`https://api.telegram.org/file/bot${this.token}/${path}`, {
        redirect: 'error',
        signal: requestSignal,
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new TelegramRequestError(response.status);
      }
      const reader = response.body.getReader();
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        const length = response.headers.get('content-length');
        if (length !== null) checkSize(Number(length));
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          const value = chunk.value;
          size += value.byteLength;
          checkSize(size);
          chunks.push(Buffer.from(value));
        }
      } finally {
        await reader.cancel();
      }
      checkSize(size);
      if ([expected, info.file_size].some((n) => n !== undefined && n !== size)) throw new InvalidMedia();
      return Buffer.concat(chunks, size);
    });
  }
}
