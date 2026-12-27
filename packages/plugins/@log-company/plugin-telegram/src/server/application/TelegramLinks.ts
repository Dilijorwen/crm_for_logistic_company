/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { isBotUsername, type TelegramInvitation, type TelegramStatus } from '../../shared/telegram';
import { isLinkCode, LINK_LIFETIME_MS, type LinkResult, TelegramLinkError } from '../domain/TelegramLink';

export interface LinkRepository {
  linked(userId: string): Promise<boolean>;
  issue(userId: string, digest: string, expiresAt: Date): Promise<'issued' | 'linked' | 'missing'>;
  consume(digest: string, telegramId: string, now: Date): Promise<LinkResult>;
  remove(userId: string, pendingOnly: boolean): Promise<void>;
}

export interface LinkCodes {
  create(): string;
  digest(code: string): string;
}

export class TelegramLinks {
  constructor(
    private readonly links: LinkRepository,
    private readonly codes: LinkCodes,
  ) {}

  async status(userId: string, botUsername: string | undefined): Promise<TelegramStatus> {
    return { linked: await this.links.linked(userId), available: !!botUsername, botUsername };
  }

  async issue(userId: string, botUsername: string | undefined): Promise<TelegramInvitation> {
    if (!isBotUsername(botUsername)) throw new TelegramLinkError('unavailable');
    const code = this.codes.create();
    const expiresAt = Date.now() + LINK_LIFETIME_MS;
    const result = await this.links.issue(userId, this.codes.digest(code), new Date(expiresAt));
    if (result !== 'issued') throw new TelegramLinkError(result);
    return { url: `https://t.me/${botUsername}?start=${code}`, expiresAt };
  }

  async connect(code: string, telegramId: string): Promise<LinkResult> {
    if (!isLinkCode(code) || !/^[1-9]\d{0,15}$/.test(telegramId)) return 'invalid';
    return this.links.consume(this.codes.digest(code), telegramId, new Date());
  }

  cancel(userId: string): Promise<void> {
    return this.links.remove(userId, true);
  }

  disconnect(userId: string): Promise<void> {
    return this.links.remove(userId, false);
  }
}
