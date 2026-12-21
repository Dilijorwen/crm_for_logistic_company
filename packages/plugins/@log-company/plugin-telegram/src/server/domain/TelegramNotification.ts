/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

const MAX_TEXT_LENGTH = 4000;

export function notificationText(title: string, content: string): string {
  const subject = title.trim();
  const body = content.trim();
  const text = [subject || 'Уведомление CRM', body !== subject && body].filter(Boolean).join('\n\n');
  if (text.length <= MAX_TEXT_LENGTH) return text;
  const cut = text.slice(0, MAX_TEXT_LENGTH - 1);
  const end = cut.charCodeAt(cut.length - 1);
  return (end >= 0xd800 && end <= 0xdbff ? cut.slice(0, -1) : cut) + '…';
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
