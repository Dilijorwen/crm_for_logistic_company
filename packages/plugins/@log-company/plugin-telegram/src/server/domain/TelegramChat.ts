/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// PostgreSQL substring counts Unicode code points and keeps surrogate pairs intact.
export const CHAT_PART_LENGTH = 3500;
export const MAX_CHAT_CAPTION = 600;

export interface ChatPart {
  author: string;
  isGroup: boolean;
  hasFile: boolean;
  attachmentId?: string | null;
  part: number;
  parts: number;
}

function heading(value: string): string {
  return Array.from(value.replace(/\s+/gu, ' ').trim()).slice(0, 160).join('');
}

export function chatText(title: string, text: string, part: ChatPart): string {
  const author = heading(part.author) || 'Сотрудник';
  const chat = part.isGroup ? '👥 ' + (heading(title) || 'Групповой чат') + '\n' + author : '💬 ' + author;
  if (part.attachmentId) return [chat, text].filter(Boolean).join('\n\n');
  const number = part.parts > 1 ? ' (' + (part.part + 1) + '/' + part.parts + ')' : '';
  return [chat + number, text, part.hasFile && part.part === 0 && '📎 Вложения доступны в CRM.']
    .filter(Boolean)
    .join('\n\n');
}
