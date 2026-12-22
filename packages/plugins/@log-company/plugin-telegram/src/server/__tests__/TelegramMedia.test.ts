/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { InvalidMedia, TelegramApi } from '../interfaces/TelegramApi';
import { telegramText } from '../domain/TelegramText';

const signal = new AbortController().signal;
const api = new TelegramApi('test-only');
const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }));
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Telegram chat attachments', () => {
  it.each([
    ['image/jpeg', 'photo.jpg', 'photo', 'sendPhoto'],
    ['image/png', 'photo.png', 'photo', 'sendPhoto'],
    ['audio/ogg', 'sample.ogg', 'document', 'sendDocument'],
    ['audio/mp4', 'sample.m4a', 'document', 'sendDocument'],
    ['audio/mpeg', 'sample.mp3', 'document', 'sendDocument'],
    ['application/pdf', 'Файл.pdf', 'document', 'sendDocument'],
  ])('uploads %s as the right multipart field', async (mimeType, name, field, method) => {
    const fetch = vi.fn().mockResolvedValue(ok({ message_id: 123 }));
    vi.stubGlobal('fetch', fetch);
    const bytes = Uint8Array.of(0, 255, 1, 16);
    const caption = telegramText('👤 ', { bold: 'Тест' }, '\n\n', { quote: 'Вопрос' }, '\n\n', { quote: 'Пример' });
    await expect(api.sendFile('901', caption, { bytes, name, mimeType }, signal)).resolves.toEqual({
      message_id: 123,
    });
    const [url, options] = fetch.mock.calls[0];
    expect(url.endsWith('/' + method)).toBe(true);
    expect(options.redirect).toBe('error');
    expect(options.body).toBeInstanceOf(FormData);
    expect(options.body.get('chat_id')).toBe('901');
    expect(options.body.get('caption')).toBe('👤 Тест\n\nВопрос\n\nПример');
    expect(JSON.parse(options.body.get('caption_entities'))).toEqual([
      { type: 'bold', offset: 3, length: 4 },
      { type: 'blockquote', offset: 9, length: 6 },
      { type: 'blockquote', offset: 17, length: 6 },
    ]);
    const blob = options.body.get(field);
    expect(blob.name).toBe(name);
    expect(blob.type).toBe(mimeType);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  });

  it('uses the original document after a rejected photo but does not resubmit on ambiguous failures', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false }), { status: 400 }))
      .mockResolvedValueOnce(ok({ message_id: 9 }))
      .mockRejectedValueOnce(Error('timeout'));
    vi.stubGlobal('fetch', fetch);
    const image = { name: 'photo.jpg', mimeType: 'image/jpeg', bytes: Uint8Array.of(5) };
    const caption = telegramText({ bold: 'Фото' });
    await api.sendFile('123', caption, image, signal);
    expect(fetch.mock.calls[1][0].endsWith('/sendDocument')).toBe(true);
    expect(fetch.mock.calls[1][1].body.get('caption_entities')).toBe(JSON.stringify(caption.entities));
    await expect(api.sendFile('123', caption, image, signal)).rejects.toThrow('timeout');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('downloads the largest photo lazily and keeps bytes out of the filename', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(ok({ file_path: 'photos/file_9.jpg', file_size: 3 }))
      .mockResolvedValueOnce(new Response(Uint8Array.of(1, 2, 3)));
    vi.stubGlobal('fetch', fetch);
    const photo = api.incoming(
      {
        message_id: 12,
        photo: [
          { file_id: 'large', width: 200, height: 200 },
          { file_id: 'small', width: 30, height: 30 },
        ],
      },
      signal,
    );
    expect(photo?.name).toBe('Фото-12.jpg');
    expect(fetch).not.toHaveBeenCalled();
    expect(await photo?.download()).toEqual(Buffer.from([1, 2, 3]));
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ file_id: 'large' });
    expect(fetch.mock.calls[1][0].endsWith('/photos/file_9.jpg')).toBe(true);
    expect(fetch.mock.calls[1][1].redirect).toBe('error');
  });

  it('refuses traversal, oversized files, malformed paths, truncated downloads and excessive declared lengths', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const document = { file_id: 'file', file_name: 'doc.pdf' };
    expect(() => api.incoming({ document: { ...document, file_name: '../x.pdf' } }, signal)).toThrow(InvalidMedia);
    expect(() => api.incoming({ document: { ...document, file_size: 20 * 1024 * 1024 + 1 } }, signal)).toThrow(
      InvalidMedia,
    );
    expect(fetch).not.toHaveBeenCalled();
    const file = api.incoming({ document }, signal);
    fetch.mockResolvedValueOnce(ok({ file_path: '../escape' }));
    await expect(file?.download()).rejects.toThrow(InvalidMedia);
    expect(fetch).toHaveBeenCalledOnce();
    fetch
      .mockResolvedValueOnce(ok({ file_path: 'docs/file.pdf', file_size: 10 }))
      .mockResolvedValueOnce(new Response('bad'));
    await expect(file?.download()).rejects.toThrow(InvalidMedia);
    fetch
      .mockResolvedValueOnce(ok({ file_path: 'docs/file.pdf' }))
      .mockResolvedValueOnce(new Response('x', { headers: { 'Content-Length': '90000000' } }));
    await expect(file?.download()).rejects.toThrow(InvalidMedia);
  });

  it('ignores voice notes and keeps ordinary files sent as documents', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const audio = { file_id: 'sample', mime_type: 'audio/ogg', file_name: 'sample.ogg' };
    expect(api.incoming({ voice: audio }, signal)).toBeUndefined();
    expect(api.incoming({ document: audio }, signal)).toMatchObject({ name: 'sample.ogg', mimeType: 'audio/ogg' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
