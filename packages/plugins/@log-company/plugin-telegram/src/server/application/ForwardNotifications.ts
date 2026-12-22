/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { type DeliveryResult, nextAttempt, notificationText } from '../domain/TelegramNotification';
import { chatText, type ChatPart } from '../domain/TelegramChat';
import type { TelegramText } from '../domain/TelegramText';

export type Delivery = {
  messageId: string;
  telegramId: string;
  title: string;
  content: string;
  attempts: number;
} & ({ chat: ChatPart & { userId: string; memberId: string } } | { chat?: undefined; createdAt: Date });

export interface NotificationQueue {
  collect(messageIds?: string[]): Promise<void>;
  claim(): Promise<Delivery | null>;
  finish(delivery: Delivery, retryAt: Date | null, telegramMessageId?: number): Promise<void>;
}

export interface AttachmentRef {
  id: string;
  messageId: string;
  memberId: string;
  userId: string;
}

export interface OutgoingFile {
  bytes: Uint8Array;
  name: string;
  mimeType: string;
}

export interface ChatFileSource {
  open(ref: AttachmentRef, telegramId: string): Promise<OutgoingFile | null>;
}

export interface NotificationSender {
  sendNotification(telegramId: string, text: TelegramText, attachment?: AttachmentRef): Promise<DeliveryResult>;
}

export class ForwardNotifications {
  constructor(
    private readonly queue: NotificationQueue,
    private readonly sender: NotificationSender,
    private readonly warn: (message: string) => void,
  ) {}

  async execute(): Promise<void> {
    const delivery = await this.queue.claim();
    if (!delivery) return;
    const text =
      'createdAt' in delivery
        ? notificationText(delivery.title, delivery.content, delivery.createdAt)
        : chatText(delivery.title, delivery.content, delivery.chat);
    const { chat } = delivery;
    const result = chat?.attachmentId
      ? await this.sender.sendNotification(delivery.telegramId, text, {
          id: chat.attachmentId,
          messageId: delivery.messageId,
          memberId: chat.memberId,
          userId: chat.userId,
        })
      : await this.sender.sendNotification(delivery.telegramId, text);
    const retryAt = nextAttempt(delivery.attempts, result, Date.now());
    if (delivery.chat && result.status === 'sent' && result.telegramMessageId) {
      await this.queue.finish(delivery, null, result.telegramMessageId);
      return;
    }
    await this.queue.finish(delivery, retryAt);
    if (delivery.chat && result.status === 'sent') {
      this.warn('Telegram не вернул идентификатор сообщения. Ответ на него недоступен.');
    }
    if (result.status !== 'sent') {
      this.warn(retryAt ? 'Отправка уведомления Telegram отложена.' : 'Уведомление Telegram не доставлено.');
    }
  }
}
