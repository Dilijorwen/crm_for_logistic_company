/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LINK_MINUTES } from '../../shared/telegram';

export const LINK_LIFETIME_MS = LINK_MINUTES * 60_000;

export type LinkResult = 'linked' | 'invalid' | 'taken';

export class TelegramLinkError extends Error {
  constructor(readonly code: 'unavailable' | 'linked' | 'missing') {
    super(code);
  }
}

export function isLinkCode(value: string): boolean {
  return /^[a-zA-Z0-9_-]{43}$/.test(value);
}
