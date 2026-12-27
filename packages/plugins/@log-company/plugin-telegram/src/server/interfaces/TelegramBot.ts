/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { setTimeout as delay } from 'node:timers/promises';
import type { AttachmentRef, ChatFileSource } from '../application/ForwardNotifications';
import { TelegramApi, TelegramRequestError, InvalidMedia, record } from './TelegramApi';
import { isBotUsername } from '../../shared/telegram';
import type { ChatReplies } from '../application/ChatReplies';
import type { TelegramBotIdentity, TelegramLinks } from '../application/TelegramLinks';
import type { LinkResult } from '../domain/TelegramLink';
import type { DeliveryResult } from '../domain/TelegramNotification';
import type { TelegramText } from '../domain/TelegramText';

const REPLIES: Record<LinkResult, string> = {
  linked: '✅ Telegram подключён к вашему профилю CRM\nОтключить его можно в меню профиля',
  invalid: '⚠️ Ссылка недействительна или устарела\nСоздайте новую в профиле CRM',
  taken: '⚠️ Этот Telegram уже подключён к другому профилю\nСначала отключите его в прежнем профиле',
};

function isMessageId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export class TelegramBot {
  private readonly api: TelegramApi;
  private controller?: AbortController;
  private running?: Promise<void>;
  private identity?: TelegramBotIdentity;

  constructor(
    private readonly token: string,
    private readonly links: Pick<TelegramLinks, 'connect'>,
    private readonly warn: (message: string) => void,
    private readonly chats?: ChatReplies,
    private readonly files?: ChatFileSource,
  ) {
    this.api = new TelegramApi(token);
  }

  get available(): boolean {
    return !!this.identity;
  }

  get username(): string | undefined {
    return this.identity?.username;
  }

  get account(): TelegramBotIdentity | undefined {
    return this.identity;
  }

  async sendNotification(
    telegramId: string,
    message: TelegramText,
    attachment?: AttachmentRef,
  ): Promise<DeliveryResult> {
    if (!this.available || !this.controller || this.controller.signal.aborted) return { status: 'retry' };
    if (!/^[1-9]\d{0,15}$/.test(telegramId)) return { status: 'rejected' };
    try {
      const file = attachment ? await this.files?.open(attachment, telegramId) : null;
      if (!this.available || this.controller.signal.aborted) return { status: 'retry' };
      if (attachment && !file) return { status: 'rejected' };
      const sent = file
        ? await this.api.sendFile(telegramId, message, file, this.controller.signal)
        : await this.api.request(
            'sendMessage',
            {
              chat_id: telegramId,
              text: message.text,
              entities: message.entities,
              link_preview_options: { is_disabled: true },
            },
            this.controller.signal,
          );
      const id = record(sent).message_id;
      return isMessageId(id) ? { status: 'sent', telegramMessageId: id } : { status: 'sent' };
    } catch (error) {
      if (error instanceof TelegramRequestError) {
        if (error.status === 400 || error.status === 403) return { status: 'rejected' };
        return { status: 'retry', retryAfterSeconds: error.retryAfterSeconds };
      }
      return { status: 'retry' };
    }
  }

  readonly start = (): void => {
    if (!this.token || this.controller) return;
    this.controller = new AbortController();
    this.running = this.poll(this.controller.signal);
  };

  readonly stop = async (): Promise<void> => {
    this.controller?.abort();
    await this.running;
    this.controller = undefined;
    this.identity = undefined;
  };

  private async poll(signal: AbortSignal): Promise<void> {
    let offset = 0;
    let retryMs = 1000;
    while (!signal.aborted) {
      try {
        if (!this.identity) {
          const bot = record(await this.api.request('getMe', {}, signal));
          if (bot.is_bot !== true || !isBotUsername(bot.username) || !isMessageId(bot.id)) {
            throw new Error('Некорректный ответ Telegram на getMe');
          }
          this.identity = { username: bot.username, id: bot.id };
        }
        const updates = await this.api.request(
          'getUpdates',
          { offset, timeout: 25, allowed_updates: ['message'] },
          signal,
        );
        if (!Array.isArray(updates)) throw new Error('Invalid Telegram response');
        for (const update of updates) {
          if (signal.aborted) return;
          const { update_id: id, message } = record(update);
          if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < offset) continue;
          await this.handleMessage(message, signal);
          offset = id + 1;
        }
        retryMs = 1000;
      } catch {
        if (signal.aborted) return;
        this.identity = undefined;
        // A transport error may contain the bot token in its URL. Never log the exception.
        this.warn('Не удалось получить или обработать команды Telegram. Повторяем подключение.');
        try {
          await delay(retryMs, undefined, { signal });
        } catch {
          if (!signal.aborted) this.warn('Не удалось дождаться повторного подключения Telegram.');
          return;
        }
        retryMs = Math.min(60_000, retryMs * 2);
      }
    }
  }

  private async handleMessage(value: unknown, signal: AbortSignal): Promise<void> {
    const message = record(value);
    const chat = record(message.chat);
    const sender = record(message.from);
    const id = sender.id;
    if (
      !this.identity ||
      chat.type !== 'private' ||
      sender.is_bot !== false ||
      chat.id !== id ||
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      message.forward_origin ||
      message.voice ||
      message.sender_chat ||
      message.via_bot
    )
      return;

    const command = typeof message.text === 'string' && /^\/start(?: (\S+))?$/.exec(message.text);
    let text: string | undefined;
    if (command) {
      text = command[1]
        ? REPLIES[await this.links.connect(command[1], String(id), this.identity.id)]
        : 'Откройте меню профиля в CRM, выберите «Telegram» и нажмите «Подключить Telegram»';
    } else {
      text = await this.handleReply(message, String(id), signal);
    }
    if (!text) return;
    try {
      await this.api.request('sendMessage', { chat_id: id, text }, signal);
    } catch {
      if (!signal.aborted) this.warn('Не удалось отправить подтверждение в Telegram.');
    }
  }

  private async handleReply(
    message: Record<string, unknown>,
    telegramId: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (!this.chats || !isMessageId(message.message_id)) return;
    const original = record(message.reply_to_message);
    const author = record(original.from);
    if (
      !this.identity?.id ||
      author.id !== this.identity.id ||
      !author.is_bot ||
      !isMessageId(original.message_id) ||
      record(original.chat).id !== Number(telegramId) ||
      original.forward_origin
    ) {
      return 'Чтобы написать в чат CRM, выберите «Ответить» на сообщении из этого чата';
    }
    try {
      const file = this.api.incoming(message, signal);
      const body = file ? message.caption : message.text;
      const text = typeof body === 'string' ? body.trim() : '';
      if ((!file && !text) || text.length > 10_000 || text.includes('\0') || (!file && text.startsWith('/'))) {
        return 'Отправьте текст, фото или файл в ответ на сообщение чата';
      }
      const result = await this.chats.reply({
        telegramId,
        replyTo: original.message_id,
        messageId: message.message_id,
        text,
        ...(file ? { file } : {}),
      });
      if (result === 'invalidFile') return '❗ Файл не отправлен\nПроверьте формат и расширение файла';
      if (result === 'duplicate') return;
      return result === 'sent'
        ? '✅ Ответ отправлен в CRM'
        : '❗ Ответ не отправлен\nПроверьте привязку и доступ к сообщению в чате CRM';
    } catch (error) {
      if (error instanceof InvalidMedia || (error instanceof TelegramRequestError && error.status === 400)) {
        return '❗ Не удалось принять вложение\nПроверьте имя и формат файла\nМаксимальный размер из Telegram — 20 МБ';
      }
      this.warn('Не удалось сохранить ответ Telegram в чате CRM.');
      return '⚠️ Не удалось подтвердить отправку\nПроверьте чат в CRM перед повтором';
    }
  }
}
