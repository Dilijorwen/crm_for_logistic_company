/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { SharedEntryChange } from './ports/DocumentShare';
import type { ApplicationLogger } from './ports/DocumentStorage';
import type { FormDocumentReceipts, FormTransactionCheck, FormTransactionStatus } from './ports/FormDocumentReceipts';
import type { TransactionContext } from './ports/ProcessDocumentsRepository';

type FormChange = {
  recoveryId?: string;
  rollback(): Promise<void>;
  commit?(): Promise<void>;
};

function failureCode(error: unknown) {
  if (error instanceof ProcessDocumentsError) return error.code;
  return error instanceof Error ? error.name : 'UnknownError';
}

export class FormDocumentChanges {
  private transaction?: TransactionContext;
  private check?: FormTransactionCheck;
  private status?: FormTransactionStatus;
  private readonly changes: FormChange[] = [];

  constructor(
    private readonly receipts: FormDocumentReceipts,
    private readonly logger: ApplicationLogger,
  ) {}

  async watch(transaction: TransactionContext): Promise<void> {
    if (this.transaction === transaction) return;
    if (this.transaction) {
      throw new ProcessDocumentsError('FORM_DRAFT_BUSY', 'Документы формы должны сохраняться в одной транзакции.');
    }
    this.check = await this.receipts.watch(transaction);
    this.transaction = transaction;
  }

  readonly onRollback = (cleanup: () => Promise<void>) => {
    this.changes.push({ rollback: cleanup });
  };

  readonly recordChange = (change: SharedEntryChange | null) => {
    if (change) this.changes.push(change);
  };

  async finish(): Promise<FormTransactionStatus | undefined> {
    if (!this.check || this.status) return this.status;
    const { transactionId } = this.check;
    let reason = 'unknown';
    try {
      this.status = await this.check.readStatus();
    } catch (error) {
      reason = failureCode(error);
      this.status = 'unknown';
    }
    if (this.status === 'unknown') {
      this.logger.error('Не удалось подтвердить сохранение документов. Временные копии оставлены для сверки.', reason, {
        transactionId,
        recoveryIds: this.changes.flatMap(({ recoveryId }) => (recoveryId ? [recoveryId] : [])),
      });
      return this.status;
    }
    // Undo replacement uploads and parent folder removals before restoring their original files.
    const committed = this.status === 'committed';
    for (const change of committed ? this.changes : this.changes.reverse()) {
      try {
        if (committed) await change.commit?.();
        else await change.rollback();
      } catch (error) {
        this.logger.error('Не удалось завершить изменение документов формы.', failureCode(error), {
          transactionId,
          recoveryId: change.recoveryId,
          operation: committed ? 'commit' : 'rollback',
        });
      }
    }
    return this.status;
  }
}
