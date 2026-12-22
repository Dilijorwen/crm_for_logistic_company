/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { telegramText, type TelegramText, type TelegramTextPart } from './TelegramText';

// PostgreSQL substring counts Unicode code points and keeps surrogate pairs intact.
export const CHAT_PART_LENGTH = 3500;
export const MAX_CHAT_CAPTION = 600;
export const MAX_QUOTE_LENGTH = 150;

interface ChatQuote {
  author: string | null;
  own: boolean;
  text: string | null;
  fileName: string | null;
}

export interface ChatPart {
  author: string;
  isGroup: boolean;
  hasFile: boolean;
  reply?: ChatQuote | null;
  attachmentId?: string | null;
  part: number;
  parts: number;
}

function singleLine(value: string, limit: number): string {
  const chars = Array.from(value.replace(/\s+/gu, ' ').trim());
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('');
}

function replyPreview(reply: ChatQuote): TelegramTextPart[] {
  if (reply.author === null) return ['\n\n', { quote: 'Исходное сообщение недоступно' }];
  const author = reply.own ? 'Вы' : singleLine(reply.author, 48) || 'Сотрудник';
  const preview = reply.text?.trim() || (reply.fileName ? '📎 ' + reply.fileName : 'Вложение');
  return ['\n', { bold: author }, '\n', { quote: singleLine(preview, MAX_QUOTE_LENGTH) }];
}

export function chatText(title: string, text: string, part: ChatPart): TelegramText {
  // Reserve space for the quote even on a full 600-character attachment caption.
  const headingLimit = part.reply ? 80 : 160;
  const author = singleLine(part.author, headingLimit) || 'Сотрудник';
  const parts: TelegramTextPart[] = part.isGroup
    ? ['👥 Группа CRM · ', { bold: singleLine(title, headingLimit) || 'Групповой чат' }, '\n', { bold: author }]
    : ['💬 Чат CRM · ', { bold: author }];
  if (!part.attachmentId && part.parts > 1) {
    parts.push(' · ', { italic: part.part + 1 + '/' + part.parts });
  }
  if (part.reply) parts.push(...replyPreview(part.reply));
  if (text) {
    parts.push('\n\n');
    if (part.reply) parts.push({ bold: 'Ответ' }, '\n');
    parts.push({ quote: text });
  }
  if (part.hasFile && !part.attachmentId && part.part === 0) parts.push('\n\n📎 Вложения доступны в CRM.');
  return telegramText(...parts);
}
