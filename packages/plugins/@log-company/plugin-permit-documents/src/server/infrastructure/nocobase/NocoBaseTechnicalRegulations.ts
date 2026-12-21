/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Transaction } from 'sequelize';
import type { Plugin } from '@nocobase/server';
import type { TechnicalRegulationRecord } from '../../application/ports/PermitDocumentRepository';
import {
  assertSameRegulation,
  uniqueRegulations,
  type TechnicalRegulationCandidate,
} from '../../domain/permit-document/TechnicalRegulation';

interface SnowflakeIdGenerator {
  generate(): string | number | bigint;
}

interface TechnicalRegulationRow {
  id: string | number | bigint;
  fsa_id: number | null;
  doc_num: string;
  name: string | null;
}

function regulation(model: Model): TechnicalRegulationRecord {
  const row = model.toJSON() as TechnicalRegulationRow;
  return { id: String(row.id), fsaId: row.fsa_id, docNum: row.doc_num, name: row.name };
}

export class NocoBaseTechnicalRegulations {
  constructor(private readonly plugin: Plugin) {}

  async findByFsaIds(fsaIds: readonly number[]): Promise<TechnicalRegulationRecord[]> {
    if (fsaIds.length === 0) {
      return [];
    }
    const records = await this.plugin.db.getRepository('technical_regulations').find({
      filter: { fsa_id: { $in: [...fsaIds] } },
      fields: ['id', 'fsa_id', 'doc_num', 'name'],
    });
    return records.map(regulation);
  }

  async resolve(candidates: readonly TechnicalRegulationCandidate[], transaction: Transaction): Promise<string[]> {
    const unique = uniqueRegulations(candidates);
    if (!unique.length) return [];

    const numbers = unique.map((candidate) => candidate.docNum);
    const fsaIds = unique.flatMap(({ fsaId }) => (fsaId === null ? [] : [fsaId]));
    const { db } = this.plugin;
    if (db.sequelize.getDialect() === 'postgres') {
      // Two documents can reference the same regulations in opposite orders.
      await db.sequelize.query(
        'select pg_advisory_xact_lock(lock_id) from (select distinct hashtext(value) as lock_id from unnest($keys::text[]) as t(value) order by lock_id) as locks',
        { bind: { keys: [...numbers, ...fsaIds.map((id) => `technical_regulations.fsa_id:${id}`)] }, transaction },
      );
    }
    const repository = db.getRepository('technical_regulations');
    const numberFilter = { doc_num: { $in: numbers } };
    const records = await repository.find({
      filter: fsaIds.length ? { $or: [numberFilter, { fsa_id: { $in: fsaIds } }] } : numberFilter,
      // Manual edits of the catalog do not acquire the importer advisory locks.
      sort: ['id'],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    const byDocNum = new Map<string, Model>();
    const byFsaId = new Map<number, Model>();
    for (const record of records) {
      const { docNum, fsaId } = regulation(record);
      byDocNum.set(docNum, record);
      if (fsaId !== null) byFsaId.set(fsaId, record);
    }

    const ids: string[] = [];
    for (const candidate of unique) {
      const numbered = byDocNum.get(candidate.docNum);
      const identified = candidate.fsaId === null ? undefined : byFsaId.get(candidate.fsaId);
      if (numbered) assertSameRegulation(regulation(numbered), candidate);
      if (identified && identified !== numbered) assertSameRegulation(regulation(identified), candidate);
      const existing = numbered ?? identified;
      if (existing) {
        const values: { fsa_id?: number; name?: string } = {};
        if (existing.get('fsa_id') == null && candidate.fsaId !== null) values.fsa_id = candidate.fsaId;
        if (!existing.get('name') && candidate.name) values.name = candidate.name;
        if (Object.keys(values).length) await existing.update(values, { transaction });
        ids.push(String(existing.get('id')));
      } else {
        const created = await repository.create({
          values: { id: this.generateId(), fsa_id: candidate.fsaId, doc_num: candidate.docNum, name: candidate.name },
          transaction,
        });
        ids.push(String(created.get('id')));
      }
    }
    return ids;
  }

  async replaceLinks(documentId: string, regulationIds: readonly string[], transaction: Transaction): Promise<void> {
    const repository = this.plugin.db.getRepository('document_technical_regulations');
    const existing = await repository.find({
      filter: { document_id: documentId },
      fields: ['technical_regulation_id'],
      transaction,
    });
    const current = new Set<string>(existing.map((record: Model) => String(record.get('technical_regulation_id'))));
    const next = new Set(regulationIds);
    const removed = [...current].filter((id) => !next.has(id));
    if (removed.length) {
      await repository.destroy({
        filter: { document_id: documentId, technical_regulation_id: { $in: removed } },
        transaction,
      });
    }
    for (const technicalRegulationId of [...next].sort()) {
      if (current.has(technicalRegulationId)) continue;
      await repository.create({
        values: {
          id: this.generateId(),
          document_id: documentId,
          technical_regulation_id: technicalRegulationId,
        },
        transaction,
      });
    }
  }

  private generateId(): string {
    const application = this.plugin.app as typeof this.plugin.app & { snowflakeIdGenerator: SnowflakeIdGenerator };
    return String(application.snowflakeIdGenerator.generate());
  }
}
