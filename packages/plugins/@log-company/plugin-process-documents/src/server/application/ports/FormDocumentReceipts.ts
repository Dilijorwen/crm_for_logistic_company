/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { TransactionContext } from './ProcessDocumentsRepository';

export interface FormDocumentReceipt {
  token: string;
  expires: number;
}

export type FormTransactionStatus = 'committed' | 'aborted' | 'unknown';

export interface FormTransactionCheck {
  transactionId: string;
  readStatus(): Promise<FormTransactionStatus>;
}

export interface FormDocumentReceipts {
  watch(transaction: TransactionContext): Promise<FormTransactionCheck>;
  claim(receipts: readonly FormDocumentReceipt[], transaction: TransactionContext): Promise<void>;
}
