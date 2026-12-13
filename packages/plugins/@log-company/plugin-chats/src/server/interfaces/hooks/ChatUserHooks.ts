/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type { WhereOptions } from 'sequelize';
import {
  OwnershipTransferConflict,
  type HandleDeletedUser,
  type ChatOwnershipTransfer,
} from '../../application/HandleDeletedUser';

interface DestroyOptions {
  transaction?: Transaction;
  individualHooks?: boolean;
  where?: WhereOptions;
  departingIds?: string[];
  context?: {
    action?: { resourceName?: string; actionName?: string; params?: { filterByTk?: unknown } };
    request?: { body?: { chatOwnershipTransfers?: unknown } };
  };
}

function choices(userId: string, options: DestroyOptions): ChatOwnershipTransfer[] {
  const raw = options.context?.request?.body?.chatOwnershipTransfers;
  if (raw === undefined) return [];
  const action = options.context?.action;
  const target = action?.params?.filterByTk;
  if (
    !Array.isArray(raw) ||
    action?.resourceName !== 'users' ||
    action.actionName !== 'destroy' ||
    Array.isArray(target) ||
    String(target) !== userId ||
    (options.departingIds?.length ?? 1) !== 1
  ) {
    throw new OwnershipTransferConflict();
  }
  return raw.map((entry: unknown) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('chatId' in entry) ||
      !('memberId' in entry) ||
      typeof entry.chatId !== 'string' ||
      typeof entry.memberId !== 'string'
    )
      throw new OwnershipTransferConflict();
    return { chatId: entry.chatId, memberId: entry.memberId };
  });
}

export class ChatUserHooks {
  constructor(
    private readonly plugin: Plugin,
    private readonly handleDeletedUser: HandleDeletedUser,
  ) {}

  register(): void {
    this.plugin.db.on('users.beforeBulkDestroy', async (options: DestroyOptions) => {
      options.individualHooks = true;
      const users = await this.plugin.db.getCollection('users').model.findAll({
        attributes: ['id'],
        where: options.where,
        transaction: options.transaction,
        order: [['id', 'ASC']],
        lock: options.transaction?.LOCK.UPDATE,
      });
      options.departingIds = users.map((user) => String(user.get('id')));
    });
    this.plugin.db.on('users.beforeDestroy', this.beforeUserDestroy);
  }

  private readonly beforeUserDestroy = async (user: Model, options: DestroyOptions): Promise<void> => {
    const userId = user.get('id');
    if (userId !== null && userId !== undefined) {
      try {
        await this.handleDeletedUser.execute(
          String(userId),
          options.transaction,
          choices(String(userId), options),
          options.departingIds,
        );
      } catch (error) {
        if (error instanceof OwnershipTransferConflict) throw Object.assign(error, { status: 409, statusCode: 409 });
        throw error;
      }
    }
  };
}
