/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import { BOT_USERNAME, type TelegramInvitation, type TelegramStatus } from '../../../../shared/telegram';

type Results = {
  status: TelegramStatus;
  issue: TelegramInvitation;
  cancel: TelegramStatus;
  disconnect: TelegramStatus;
};
export type TelegramAction = keyof Results;

export async function telegramRequest<T extends keyof Results>(api: APIClient, action: T): Promise<Results[T]> {
  const { data } = await api.request<Results[T] | { data: Results[T] }>({
    url: 'myTelegram:' + action,
    method: 'post',
    data: {},
    skipNotify: true,
  });
  const result = 'data' in data ? data.data : data;
  if (action === 'issue') {
    const prefix = `https://t.me/${BOT_USERNAME}?start=`;
    if (
      !('url' in result) ||
      !result.url.startsWith(prefix) ||
      !/^[\w-]{43}$/.test(result.url.slice(prefix.length)) ||
      !Number.isFinite(result.expiresAt)
    ) {
      throw new Error('Некорректная ссылка Telegram');
    }
  } else if (!('linked' in result) || typeof result.linked !== 'boolean' || typeof result.available !== 'boolean') {
    throw new Error('Некорректный статус Telegram');
  }
  return result;
}
