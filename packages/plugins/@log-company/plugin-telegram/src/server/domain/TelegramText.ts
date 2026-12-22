/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export interface TelegramText {
  text: string;
  entities: { type: 'bold' | 'italic' | 'blockquote'; offset: number; length: number }[];
}

export type TelegramTextPart = string | { bold: string } | { italic: string } | { quote: string };

// Keep CRM input literal. Telegram entity offsets use UTF-16 units, like String.length.
export function telegramText(...parts: TelegramTextPart[]): TelegramText {
  let text = '';
  const entities: TelegramText['entities'] = [];
  function append(type: TelegramText['entities'][number]['type'], value: string) {
    if (!value) return;
    entities.push({ type, offset: text.length, length: value.length });
    text += value;
  }
  for (const part of parts) {
    if (typeof part === 'string') text += part;
    else if ('bold' in part) append('bold', part.bold);
    else if ('italic' in part) append('italic', part.italic);
    else append('blockquote', part.quote);
  }
  return { text, entities };
}
