/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { TelegramLinks, type LinkRepository } from '../application/TelegramLinks';
import { linkCodes } from '../infrastructure/LinkCodes';
import { TelegramBot } from '../interfaces/TelegramBot';
import { telegramText } from '../domain/TelegramText';

function reply(result: unknown) {
  return new Response(JSON.stringify({ ok: true, result }));
}
const identity = { username: 'glg_crm_bot', is_bot: true, id: 999 };
function waiting(_url: string, options: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    options.signal?.addEventListener('abort', () => reject(new Error('Stopped')));
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Telegram bot', () => {
  it.each([
    ['linked', '✅ Telegram подключён к вашему профилю CRM\nОтключить его можно в меню профиля'],
    ['invalid', '⚠️ Ссылка недействительна или устарела\nСоздайте новую в профиле CRM'],
    ['taken', '⚠️ Этот Telegram уже подключён к другому профилю\nСначала отключите его в прежнем профиле'],
  ])('only accepts private, first-hand commands and returns the %s status', async (status, expected) => {
    const code = linkCodes.create();
    const message = { text: '/start ' + code, chat: { type: 'private', id: 501 }, from: { id: 501, is_bot: false } };
    const messages = [
      { ...message, chat: { type: 'group', id: 501 } },
      { ...message, from: { id: 501, is_bot: true } },
      { ...message, from: { id: 505, is_bot: false } },
      { ...message, forward_origin: { type: 'user' } },
      { ...message, text: '/start' },
      message,
    ];
    const fetch = vi
      .fn(waiting)
      .mockResolvedValueOnce(reply(identity))
      .mockResolvedValueOnce(reply(messages.map((message, update_id) => ({ message, update_id }))))
      .mockResolvedValueOnce(reply({}))
      .mockResolvedValueOnce(reply({}));
    vi.stubGlobal('fetch', fetch);
    const connect = vi.fn().mockResolvedValue(status);
    const warn = vi.fn();
    const bot = new TelegramBot('test', { connect }, warn);
    bot.start();
    bot.start();
    try {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(5));
      expect(bot.available).toBe(true);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(connect).toHaveBeenCalledWith(code, '501', identity.id);
      const requests = fetch.mock.calls.map(([url, options]) => [
        url.split('/').pop(),
        JSON.parse(String(options.body)),
      ]);
      expect(requests[2]).toEqual([
        'sendMessage',
        { chat_id: 501, text: 'Откройте меню профиля в CRM, выберите «Telegram» и нажмите «Подключить Telegram»' },
      ]);
      expect(requests[3]).toEqual(['sendMessage', { chat_id: 501, text: expected }]);
      expect(requests[4]).toEqual(['getUpdates', expect.objectContaining({ offset: 6 })]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      await bot.stop();
    }
    expect(fetch.mock.calls[4][1].signal?.aborted).toBe(true);
    expect(bot.available).toBe(false);
  });

  it('stays offline without a token', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const off = new TelegramBot('', { connect: vi.fn() }, vi.fn());
    off.start();
    expect(fetch).not.toHaveBeenCalled();
    expect(off.available).toBe(false);
    expect(off.username).toBeUndefined();
  });

  it.each(['glg_crm_bot', 'glg_crm_test_bot', 'AnotherCRM_Bot'])(
    'uses getMe for the invitation to @%s',
    async (username) => {
      const fetch = vi.fn(waiting).mockResolvedValueOnce(reply({ username, is_bot: true, id: 999 }));
      vi.stubGlobal('fetch', fetch);
      const repository: LinkRepository = {
        connection: vi.fn().mockResolvedValue(null),
        issue: vi.fn().mockResolvedValue('issued'),
        consume: vi.fn(),
        remove: vi.fn(),
      };
      const links = new TelegramLinks(repository, linkCodes);
      const bot = new TelegramBot('test', links, vi.fn());
      bot.start();
      try {
        await vi.waitFor(() => expect(bot.available).toBe(true));
        expect(await links.status('1', bot.account)).toEqual({
          linked: false,
          available: true,
          botUsername: username,
        });
        const { url } = await links.issue('1', bot.account);
        expect(url.startsWith(`https://t.me/${username}?start=`)).toBe(true);
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        await bot.stop();
      }
      expect(bot.username).toBeUndefined();
      await expect(links.issue('1', bot.account)).rejects.toMatchObject({ code: 'unavailable' });
      expect(repository.issue).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { ...identity, is_bot: false },
    { is_bot: true },
    { ...identity, id: undefined },
    { ...identity, id: 0 },
    { ...identity, id: 1.5 },
    { ...identity, id: Number.MAX_SAFE_INTEGER + 1 },
    { ...identity, username: 12345 },
    { ...identity, username: 'invalid/bot' },
    { ...identity, username: 'other_bot?start=test' },
    { ...identity, username: 'a'.repeat(33) },
  ])('does not start polling with an invalid getMe identity %o', async (invalid) => {
    const fetch = vi.fn(waiting).mockResolvedValueOnce(reply(invalid));
    vi.stubGlobal('fetch', fetch);
    const warn = vi.fn();
    const bot = new TelegramBot('test', { connect: vi.fn() }, warn);
    bot.start();
    try {
      await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
      expect(bot.available).toBe(false);
      expect(bot.username).toBeUndefined();
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      await bot.stop();
    }
  });

  it('clears the username after a polling error and refreshes it on reconnect', async () => {
    const fetch = vi
      .fn(waiting)
      .mockResolvedValueOnce(reply(identity))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(reply({ ...identity, username: 'glg_crm_test_bot' }));
    vi.stubGlobal('fetch', fetch);
    const warn = vi.fn();
    const bot = new TelegramBot('test', { connect: vi.fn() }, warn);
    bot.start();
    try {
      await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
      expect(bot.username).toBeUndefined();
      expect(bot.available).toBe(false);
      await vi.waitFor(() => expect(bot.username).toBe('glg_crm_test_bot'), { timeout: 3000 });
      expect(bot.available).toBe(true);
    } finally {
      await bot.stop();
    }
  });

  it('sends formatting separately from literal CRM text and distinguishes throttling from a blocked bot', async () => {
    const fetch = vi
      .fn(waiting)
      .mockResolvedValueOnce(reply(identity))
      .mockImplementationOnce(waiting)
      .mockResolvedValueOnce(reply({}))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, parameters: { retry_after: 30 } }), { status: 429 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: false }), { status: 403 }))
      .mockRejectedValueOnce(new Error('secret marker'));
    vi.stubGlobal('fetch', fetch);
    const bot = new TelegramBot('test', { connect: vi.fn() }, vi.fn());
    const send = () => bot.sendNotification('551', telegramText('💬 ', { bold: '<test>' }));
    expect(await send()).toEqual({ status: 'retry' });
    expect(fetch).not.toHaveBeenCalled();
    bot.start();
    try {
      await vi.waitFor(() => expect(bot.available).toBe(true));
      expect(await bot.sendNotification('-551', telegramText('private'))).toEqual({ status: 'rejected' });
      expect(await send()).toEqual({ status: 'sent' });
      const [url, options] = fetch.mock.calls[2];
      expect(url.endsWith('/sendMessage')).toBe(true);
      expect(JSON.parse(String(options.body))).toEqual({
        chat_id: '551',
        text: '💬 <test>',
        entities: [{ type: 'bold', offset: 3, length: 6 }],
        link_preview_options: { is_disabled: true },
      });
      expect(await send()).toEqual({ status: 'retry', retryAfterSeconds: 30 });
      expect(await send()).toEqual({ status: 'rejected' });
      expect(await send()).toEqual({ status: 'retry' });
    } finally {
      await bot.stop();
    }
  });

  it('routes only first-hand replies and distinguishes guidance, success, errors and unconfirmed delivery', async () => {
    const botUser = { ...identity, id: 999 };
    const chat = { type: 'private', id: 501 };
    const original = { message_id: 70, chat, from: botUser, text: 'untrusted chat 99' };
    const answer = {
      message_id: 71,
      from: { id: 501, is_bot: false },
      chat,
      reply_to_message: original,
      text: ' Готово ',
    };
    const document = { file_id: 'sample', file_name: 'Файл.txt', mime_type: 'text/plain' };
    const messages = [
      { ...answer, forward_origin: {} },
      { ...answer, from: { id: 500, is_bot: false } },
      { ...answer, chat: { type: 'group', id: 501 } },
      { ...answer, reply_to_message: { ...original, from: { id: 888, is_bot: true } } },
      { ...answer, reply_to_message: { ...original, chat: { ...chat, id: 42 } } },
      { ...answer, reply_to_message: undefined },
      { ...answer, text: undefined, photo: [] },
      { ...answer, text: undefined, voice: { file_id: 'ignored' }, caption: 'Не публиковать' },
      { ...answer, text: '/help' },
      answer,
      { ...answer, message_id: 72 },
      { ...answer, message_id: 73 },
      { ...answer, message_id: 74, text: undefined, document },
      { ...answer, message_id: 75, text: undefined, document: { ...document, file_size: 21 * 1024 * 1024 } },
      { ...answer, message_id: 76 },
    ];
    const replies = {
      reply: vi
        .fn()
        .mockResolvedValueOnce('sent')
        .mockResolvedValueOnce('unavailable')
        .mockResolvedValueOnce('duplicate')
        .mockResolvedValueOnce('invalidFile')
        .mockRejectedValueOnce(new Error('Delivery unknown')),
    };
    const responses: string[] = [];
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith('/getMe')) return reply(botUser);
      if (url.endsWith('/getUpdates')) {
        return JSON.parse(String(options.body)).offset === 0
          ? reply(messages.map((message, update_id) => ({ message, update_id })))
          : waiting(url, options);
      }
      responses.push(JSON.parse(String(options.body)).text);
      return reply({ message_id: 700 });
    });
    vi.stubGlobal('fetch', fetch);
    const bot = new TelegramBot('test', { connect: vi.fn() }, vi.fn(), replies);
    bot.start();
    try {
      await vi.waitFor(() => expect(responses).toHaveLength(10));
      expect(replies.reply).toHaveBeenCalledTimes(5);
      expect(replies.reply).toHaveBeenNthCalledWith(1, {
        telegramId: '501',
        replyTo: 70,
        messageId: 71,
        text: 'Готово',
      });
      const chooseReply = 'Чтобы написать в чат CRM, выберите «Ответить» на сообщении из этого чата';
      const sendContent = 'Отправьте текст, фото или файл в ответ на сообщение чата';
      expect(responses).toEqual([
        chooseReply,
        chooseReply,
        chooseReply,
        sendContent,
        sendContent,
        '✅ Ответ отправлен в CRM',
        '❗ Ответ не отправлен\nПроверьте привязку и доступ к сообщению в чате CRM',
        '❗ Файл не отправлен\nПроверьте формат и расширение файла',
        '❗ Не удалось принять вложение\nПроверьте имя и формат файла\nМаксимальный размер из Telegram — 20 МБ',
        '⚠️ Не удалось подтвердить отправку\nПроверьте чат в CRM перед повтором',
      ]);
      expect(await bot.sendNotification('501', telegramText('Привет'))).toEqual({
        status: 'sent',
        telegramMessageId: 700,
      });
    } finally {
      await bot.stop();
    }
  });

  it('does not log token-bearing errors and cancels reconnect on shutdown', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private-test-marker')));
    const warn = vi.fn();
    const bot = new TelegramBot('test', { connect: vi.fn() }, warn);
    bot.start();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    await bot.stop();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-test-marker');
  });
});

describe('Telegram links', () => {
  it('refuses malformed codes or identities, never issuing while offline', async () => {
    const repository: LinkRepository = { connection: vi.fn(), issue: vi.fn(), consume: vi.fn(), remove: vi.fn() };
    const links = new TelegramLinks(repository, linkCodes);
    await expect(links.issue('1', undefined)).rejects.toMatchObject({ code: 'unavailable' });
    await expect(links.issue('1', { id: 999, username: 'bot/path' })).rejects.toMatchObject({ code: 'unavailable' });
    expect(repository.issue).not.toHaveBeenCalled();
    expect(await links.connect('abc', '500', identity.id)).toBe('invalid');
    expect(await links.connect(linkCodes.create(), '-1', identity.id)).toBe('invalid');
    expect(repository.consume).not.toHaveBeenCalled();
  });
});
