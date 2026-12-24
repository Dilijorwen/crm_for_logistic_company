/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import type {
  FormDocumentReceipt,
  FormDocumentReceipts,
  FormTransactionCheck,
} from '../../../application/ports/FormDocumentReceipts';
import type { TransactionContext } from '../../../application/ports/ProcessDocumentsRepository';
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';

export const draftReceiptsTable = 'process_document_draft_receipts';

export class NocoBaseFormDocumentReceipts implements FormDocumentReceipts {
  constructor(private readonly database: Database) {}

  async watch(transaction: TransactionContext): Promise<FormTransactionCheck> {
    // A savepoint can roll back independently of the top-level transaction returned by PostgreSQL.
    if ('parent' in transaction && transaction.parent) {
      throw new ProcessDocumentsError('FORM_DRAFT_BUSY', 'Сохраните документы в основной форме одной записи.');
    }
    // Sequelize 6 runs afterCommit even if COMMIT failed. Only the primary knows the outcome.
    const [rows] = await this.database.sequelize.query('SELECT pg_current_xact_id()::text AS xid', {
      transaction: transaction as Transaction,
    });
    const xid = (rows[0] as { xid?: string })?.xid;
    if (!xid) throw new ProcessDocumentsError('FORM_DRAFT_BUSY', 'Не удалось начать сохранение документов.');
    return {
      transactionId: xid,
      readStatus: async () => {
        const [result] = await this.database.sequelize.query('SELECT pg_xact_status(CAST($1 AS xid8)) AS status', {
          bind: [xid],
          transaction: null,
          useMaster: true,
        });
        const status = (result[0] as { status?: string })?.status;
        return status === 'committed' || status === 'aborted' ? status : 'unknown';
      },
    };
  }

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
