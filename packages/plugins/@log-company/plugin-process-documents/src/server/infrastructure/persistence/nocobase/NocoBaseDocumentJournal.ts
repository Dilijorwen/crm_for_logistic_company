/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import type { DocumentEvent, DocumentEventPage } from '../../../../contracts/documentIntegrity';
import {
  integrityPageSize,
  type DocumentChange,
  type DocumentJournal,
} from '../../../application/ports/DocumentJournal';
import type { TransactionContext } from '../../../application/ports/ProcessDocumentsRepository';

export const documentEventsTable = 'process_document_events';

export class NocoBaseDocumentJournal implements DocumentJournal {
  constructor(private readonly db: Database) {}

  async sharedIds(after = '0'): Promise<string[]> {
    const [rows] = await this.db.sequelize.query(
      `SELECT id::text AS "documentId" FROM process_documents
       WHERE id > :after AND storage_key LIKE 'smb:%' ORDER BY id LIMIT :limit`,
      { replacements: { after, limit: integrityPageSize + 1 } },
    );
    return (rows as { documentId: string }[]).map((row) => row.documentId);
  }

  async record(owner: string, actorId: string, changes: readonly DocumentChange[], tx: TransactionContext) {
    if (!changes.length) return;
    // The caller holds the owner's transaction lock. Only transitions between observations are events.
    await this.db.sequelize.query(
      `INSERT INTO ${documentEventsTable} (owner, actor_id, target, target_id, title, next_title, kind, occurred_at)
       SELECT :owner, :actorId, c.target, c."targetId", c.title, c."nextTitle", c.kind, clock_timestamp()
       FROM jsonb_to_recordset(CAST(:changes AS jsonb))
         AS c(target text, "targetId" bigint, title text, "nextTitle" text, kind text)
       LEFT JOIN LATERAL (
         SELECT kind FROM ${documentEventsTable}
         WHERE target = c.target AND target_id = c."targetId"
           AND kind IN ('missingFile','missingFolder','returned','restored','forgotten','deleted')
         ORDER BY id DESC LIMIT 1
       ) previous ON TRUE
       WHERE CASE
         WHEN c.kind = 'returned' THEN previous.kind IN ('missingFile','missingFolder')
         WHEN c.kind IN ('missingFile','missingFolder') THEN previous.kind IS DISTINCT FROM c.kind
         ELSE TRUE END`,
      { replacements: { owner, actorId, changes: JSON.stringify(changes) }, transaction: tx as Transaction },
    );
  }

  async history(before?: string): Promise<DocumentEventPage> {
    const [rows] = await this.db.sequelize.query(
      `SELECT id::text AS "eventId", owner, actor_id::text AS "actorId", target, target_id::text AS "targetId",
              title, next_title AS "nextTitle", kind, occurred_at AS "occurredAt"
       FROM ${documentEventsTable} WHERE (:before IS NULL OR id < :before) ORDER BY id DESC LIMIT :limit`,
      { replacements: { before: before ?? null, limit: integrityPageSize + 1 } },
    );
    const events = (rows as (Omit<DocumentEvent, 'id'> & { eventId: string })[])
      .slice(0, integrityPageSize)
      .map(({ eventId, occurredAt, ...event }) => ({
        ...event,
        id: eventId,
        occurredAt: new Date(occurredAt).toISOString(),
      }));
    return { events, ...(rows.length > integrityPageSize && { next: events[events.length - 1].id }) };
  }
}
