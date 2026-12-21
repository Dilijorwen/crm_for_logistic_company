/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const BOT_USERNAME = 'glg_crm_bot';
export const LINK_MINUTES = 5;

export interface TelegramStatus {
  linked: boolean;
  available: boolean;
}

export interface TelegramInvitation {
  url: string;
  expiresAt: number;
}
