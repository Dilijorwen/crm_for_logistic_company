/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { type Database, Op, UniqueConstraintError } from '@nocobase/database';
import type { LinkRepository } from '../application/TelegramLinks';
import type { LinkResult } from '../domain/TelegramLink';

export const LINK_COLLECTION = 'lc_telegram_links';

export class NocoBaseLinkRepository implements LinkRepository {
  constructor(private readonly db: Database) {}

  async connection(userId: string): Promise<{ botId: number | null } | null> {
    const link = await this.db.getModel(LINK_COLLECTION).findByPk(userId, { attributes: ['telegramId', 'botId'] });
    if (link?.get('telegramId') == null) return null;
    const id = link.get('botId');
    return { botId: id == null ? null : Number(id) };
  }

  async issue(
    userId: string,
    digest: string,
    expiresAt: Date,
    botId: number,
  ): Promise<'issued' | 'linked' | 'missing'> {
    return this.db.sequelize.transaction(async (transaction) => {
      // Lock the owner even before the first invitation exists, then serialize reissue with consumption.
      const options = { transaction, lock: transaction.LOCK.UPDATE };
      const user = await this.db.getModel('users').findByPk(userId, { ...options, attributes: ['id'] });
      if (!user) return 'missing';
      const model = this.db.getModel(LINK_COLLECTION);
      const current = await model.findByPk(userId, options);
      if (current?.get('telegramId') != null) return 'linked';
      if (current) await current.update({ digest, expiresAt, botId }, { transaction });
      else await model.create({ userId, digest, expiresAt, botId }, { transaction });
      return 'issued';
    });
  }

  async consume(digest: string, telegramId: string, now: Date, botId: number): Promise<LinkResult> {
    try {
      const [count] = await this.db
        .getModel(LINK_COLLECTION)
        .update(
          { telegramId, notificationsSince: now, chatsSince: now, digest: null, expiresAt: null },
          { where: { digest, botId, expiresAt: { [Op.gt]: now }, telegramId: null } },
        );
      return count === 1 ? 'linked' : 'invalid';
    } catch (error) {
      if (error instanceof UniqueConstraintError) return 'taken';
      throw error;
    }
  }

  async remove(userId: string, pendingOnly: boolean): Promise<void> {
    await this.db.getModel(LINK_COLLECTION).destroy({ where: pendingOnly ? { userId, telegramId: null } : { userId } });
  }
}
