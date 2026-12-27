/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Plugin } from '@nocobase/server';
import { TelegramLinks } from './application/TelegramLinks';
import { linkCodes } from './infrastructure/LinkCodes';
import { NocoBaseChatQueue } from './infrastructure/NocoBaseChatQueue';
import { NocoBaseChatFiles, type ChatFiles } from './infrastructure/NocoBaseChatFiles';
import { type ChatSender, NocoBaseChatReplies } from './infrastructure/NocoBaseChatReplies';
import { NocoBaseLinkRepository } from './infrastructure/NocoBaseLinkRepository';
import { INBOX_COLLECTION, NocoBaseNotificationQueue } from './infrastructure/NocoBaseNotificationQueue';
import { NotificationWorker } from './interfaces/NotificationWorker';
import { TelegramBot } from './interfaces/TelegramBot';
import { TelegramController } from './interfaces/TelegramController';

export default class PluginTelegramServer extends Plugin {
  private bot?: TelegramBot;
  private notifications?: NotificationWorker;
  private chats?: NotificationWorker;

  private readonly chatSender = (): ChatSender | undefined =>
    this.app.pm.get<Plugin & { sendMessage?: ChatSender }>('@log-company/plugin-chats')?.sendMessage;

  async load(): Promise<void> {
    const links = new TelegramLinks(new NocoBaseLinkRepository(this.db), linkCodes);
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
    const warn = (message: string) => this.app.logger.warn(message);
    const botId = (): number | undefined => bot.account?.id;
    const files = new NocoBaseChatFiles(
      this.db,
      () => this.app.pm.get<Plugin & { chatFiles?: ChatFiles }>('@log-company/plugin-chats')?.chatFiles,
      botId,
    );
    const bot = new TelegramBot(
      token,
      links,
      warn,
      new NocoBaseChatReplies(this.db, this.chatSender, botId, files),
      files,
    );
    this.bot = bot;
    new TelegramController(this, links, () => bot.account).register();
    this.app.on('afterStart', bot.start);
    this.app.on('beforeStop', bot.stop);
    if (token) {
      this.notifications = new NotificationWorker(new NocoBaseNotificationQueue(this.db, botId), bot, warn);
      this.chats = new NotificationWorker(new NocoBaseChatQueue(this.db, botId), bot, warn);
      this.app.on('afterStart', this.startNotifications);
      this.app.on('beforeStop', this.stopNotifications);
    }
  }

  private readonly startNotifications = (): void => {
    if (this.notifications && this.db.getCollection(INBOX_COLLECTION)) {
      this.app.off('ws:sendToUser', this.notifications.onMessage);
      this.app.on('ws:sendToUser', this.notifications.onMessage);
      this.notifications.start();
    }
    if (this.chats && this.chatSender() && this.db.getCollection('chat_messages')) {
      this.app.off('log-company:chatMessageCreated', this.chats.onChatMessage);
      this.app.on('log-company:chatMessageCreated', this.chats.onChatMessage);
      this.chats.start();
    }
  };

  private readonly stopNotifications = async (): Promise<void> => {
    if (this.notifications) this.app.off('ws:sendToUser', this.notifications.onMessage);
    if (this.chats) this.app.off('log-company:chatMessageCreated', this.chats.onChatMessage);
    await Promise.all([this.notifications?.stop(), this.chats?.stop()]);
  };

  async install(): Promise<void> {
    const { afterLoad } = await this.loadMigrations();
    await this.db.createMigrator({ migrations: afterLoad }).up();
  }

  async afterDisable(): Promise<void> {
    if (!this.bot) return;
    this.app.off('afterStart', this.bot.start);
    this.app.off('beforeStop', this.bot.stop);
    this.app.off('afterStart', this.startNotifications);
    this.app.off('beforeStop', this.stopNotifications);
    await Promise.all([this.bot.stop(), this.stopNotifications()]);
  }

  async afterRemove(): Promise<void> {
    await this.afterDisable();
  }
}
