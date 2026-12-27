/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const LINK_MINUTES = 5;

export function isBotUsername(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value);
}

export interface TelegramStatus {
  linked: boolean;
  available: boolean;
  botUsername?: string;
  requiresReconnect?: boolean;
}

export interface TelegramInvitation {
  url: string;
  expiresAt: number;
}
