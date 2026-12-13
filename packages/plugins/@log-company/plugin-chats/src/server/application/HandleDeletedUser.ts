/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ChatMemberRepository } from './ports/ChatMemberRepository';
import type { ChatMessageRepository } from './ports/ChatMessageRepository';
import type { ChatRepository } from './ports/ChatRepository';
import type { Clock } from './ports/Clock';
import type { TransactionContext, TransactionManager } from './ports/TransactionManager';

export interface ChatOwnershipTransfer {
  chatId: string;
  memberId: string;
}

export class OwnershipTransferConflict extends Error {
  constructor(reason: 'noCandidate' | 'busy' | 'choice' = 'choice') {
    super(
      reason === 'busy'
        ? 'Чат обновляется. Повторите увольнение.'
        : reason === 'noCandidate'
          ? 'Сначала добавьте в группу ещё одного участника.'
          : 'Увольнение отменено. Выберите нового владельца каждой группы из действующих участников в оргструктуре.',
    );
  }
}

export class HandleDeletedUser {
  constructor(
    private readonly chats: ChatRepository,
    private readonly members: ChatMemberRepository,
    private readonly messages: ChatMessageRepository,
    private readonly transactions: TransactionManager,
    private readonly clock: Clock,
  ) {}

  transferOptions(userId: string) {
    return this.members.listOwnershipTransfers(userId, [userId]);
  }

  async execute(
    userId: string,
    existingTransaction?: TransactionContext,
    transfers: ChatOwnershipTransfer[] = [],
    departingIds: string[] = [userId],
  ): Promise<void> {
    await this.transactions.execute(async (transaction) => {
      const groups = await this.members.listOwnershipTransfers(userId, departingIds, transaction);
      if (groups.some((group) => !group.candidates.length)) throw new OwnershipTransferConflict('noCandidate');
      if (groups.length !== transfers.length || (groups.length && !existingTransaction))
        throw new OwnershipTransferConflict();
      const choices = new Map(transfers.map(({ chatId, memberId }) => [chatId, memberId]));
      for (const { chatId, candidates } of groups) {
        const memberId = choices.get(chatId);
        if (!memberId || !candidates.some((candidate) => candidate.memberId === memberId))
          throw new OwnershipTransferConflict();
        if (!(await this.members.promoteOwner(chatId, memberId, transaction))) throw new OwnershipTransferConflict();
      }
      const now = this.clock.now();
      await this.members.deactivateUser(userId, now, transaction);
      await this.messages.anonymizeUser(userId, transaction);
      await this.chats.anonymizeCreator(userId, transaction);
    }, existingTransaction);
  }
}
