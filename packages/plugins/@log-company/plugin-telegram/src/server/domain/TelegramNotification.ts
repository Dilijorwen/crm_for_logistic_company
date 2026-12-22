/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { telegramText, type TelegramText } from './TelegramText';

const MAX_TEXT_LENGTH = 4000;
const SOURCE = 'Уведомление CRM';
const timeZone = 'Asia/Vladivostok';
const date = new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' });
const time = new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const end = cut.charCodeAt(cut.length - 1);
  return (end >= 0xd800 && end <= 0xdbff ? cut.slice(0, -1) : cut) + '…';
}

export function notificationText(title: string, content: string, createdAt: Date): TelegramText {
  const subject = title.trim();
  const body = content.trim();
  const header = '🔔 ' + SOURCE;
  const timestamp = date.format(createdAt) + ' · ' + time.format(createdAt);
  const limit = MAX_TEXT_LENGTH - header.length - timestamp.length - 2;
  const titleSeparator = subject && subject !== SOURCE ? '\n' : '';
  const visibleTitle = titleSeparator ? shorten(subject, limit - titleSeparator.length) : '';
  const remaining = limit - titleSeparator.length - visibleTitle.length - 2;
  const details = body !== subject && remaining > 0 ? shorten(body, remaining) : '';
  return telegramText(
    header,
    titleSeparator,
    { bold: visibleTitle },
    details ? '\n\n' : '',
    { quote: details },
    '\n\n',
    { italic: timestamp },
  );
}

export type DeliveryResult =
  | { status: 'sent'; telegramMessageId?: number }
  | { status: 'rejected' }
  | { status: 'retry'; retryAfterSeconds?: number };

export function nextAttempt(attempt: number, result: DeliveryResult, now: number): Date | null {
  if (result.status !== 'retry' || attempt >= 6) return null;
  const delaySeconds = Math.max(5 * 3 ** (attempt - 1), result.retryAfterSeconds ?? 0);
  return new Date(now + delaySeconds * 1000);
}
