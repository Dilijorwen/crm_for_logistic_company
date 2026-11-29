/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import type { FormDocumentReceipt, FormDocumentReceipts } from '../../../application/ports/FormDocumentReceipts';
import type { TransactionContext } from '../../../application/ports/ProcessDocumentsRepository';
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';

export const draftReceiptsTable = 'process_document_draft_receipts';

export class NocoBaseFormDocumentReceipts implements FormDocumentReceipts {
  constructor(private readonly database: Database) {}

  async claim(receipts: readonly FormDocumentReceipt[], transaction: TransactionContext): Promise<void> {
    if (!receipts.length) return;
    const databaseTransaction = transaction as Transaction;
    await this.database.sequelize.query(`DELETE FROM ${draftReceiptsTable} WHERE expires_at <= now()`, {
      transaction: databaseTransaction,
    });
    const [claimed] = await this.database.sequelize.query(
      `INSERT INTO ${draftReceiptsTable} (token, expires_at)
       SELECT token, to_timestamp(expires / 1000.0)
       FROM jsonb_to_recordset(CAST(:receipts AS jsonb)) AS item(token uuid, expires bigint)
       ORDER BY token
       ON CONFLICT (token) DO NOTHING RETURNING token`,
      { replacements: { receipts: JSON.stringify(receipts) }, transaction: databaseTransaction },
    );
    if (claimed.length !== receipts.length) {
      throw new ProcessDocumentsError('FORM_DRAFT_EXPIRED', 'Этот черновик уже сохранён. Очистите его в форме.');
    }
  }
}
