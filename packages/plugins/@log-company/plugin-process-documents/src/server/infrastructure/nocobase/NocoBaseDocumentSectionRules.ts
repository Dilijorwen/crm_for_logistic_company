/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import type { Transaction } from '@nocobase/database';
import type { TransactionContext } from '../../application/ports/ProcessDocumentsRepository';
import type { Plugin } from '@nocobase/server';
import { documentRights } from '../../../contracts/processDocuments';
import type { DocumentAccessRule, DocumentSection } from '../../../contracts/processDocuments';
import type { DocumentSectionRulesRepository } from '../../application/DocumentSectionAccess';
import { documentSectionRulesCollection } from '../../collections/processDocumentSectionRules';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

export class NocoBaseDocumentSectionRules implements DocumentSectionRulesRepository {
  constructor(private readonly plugin: Plugin) {}

  async read(section: DocumentSection, companyId: string | null): Promise<DocumentAccessRule[]> {
    const record = await this.plugin.db.getRepository(documentSectionRulesCollection).findOne({
      filterByTk: this.key(section, companyId),
    });
    return record?.get('rules') ?? [];
  }

  async save(
    section: DocumentSection,
    companyId: string | null,
    rules: DocumentAccessRule[],
    expectedRules?: DocumentAccessRule[],
  ): Promise<void> {
    const id = this.key(section, companyId);
    await this.plugin.db.sequelize.transaction((transaction) => this.saveRules(id, rules, expectedRules, transaction));
  }

  async readPatterns(
    keys: readonly string[],
    transaction?: TransactionContext,
  ): Promise<Map<string, DocumentAccessRule[]>> {
    const ids = new Map(keys.map((key) => [this.patternId(key), key]));
    if (!ids.size) return new Map();
    const records = await this.plugin.db.getCollection(documentSectionRulesCollection).model.findAll({
      where: { id: Array.from(ids.keys()) },
      attributes: ['id', 'rules'],
      transaction: transaction as Transaction | undefined,
    });
    const result = new Map<string, DocumentAccessRule[]>();
    for (const row of records) {
      const key = ids.get(row.get('id'));
      if (key) result.set(key, row.get('rules'));
    }
    return result;
  }

  async saveSection(
    section: DocumentSection,
    companyId: string | null,
    rules: DocumentAccessRule[],
    expectedRules: DocumentAccessRule[],
    transaction: TransactionContext,
  ) {
    await this.saveRules(this.key(section, companyId), rules, expectedRules, transaction as Transaction);
  }

  async savePattern(
    key: string,
    rules: DocumentAccessRule[],
    expectedRules: DocumentAccessRule[],
    transaction: TransactionContext,
  ) {
    await this.saveRules(this.patternId(key), rules, expectedRules, transaction as Transaction);
  }

  private patternId(key: string) {
    return `pattern:${createHash('sha256').update(key).digest('hex')}`;
  }

  private async saveRules(
    id: string,
    rules: DocumentAccessRule[],
    expectedRules: DocumentAccessRule[] | undefined,
    transaction: Transaction,
  ) {
    const db = this.plugin.db;
    const model = db.getCollection(documentSectionRulesCollection).model;
    // The key covers both existing rules and the first write, when there is no row to lock.
    await db.sequelize.query('select pg_advisory_xact_lock(hashtextextended(:key, 0))', {
      replacements: { key: `log-company:document-section:${id}` },
      transaction,
    });
    if (expectedRules) {
      const record = await model.findByPk(id, { transaction });
      const currentRules: DocumentAccessRule[] = record?.get('rules') ?? [];
      const normalize = (values: DocumentAccessRule[]) =>
        values.map(({ kind, subject, rights }) => [kind, subject, ...documentRights.map((right) => rights[right])]);
      if (JSON.stringify(normalize(currentRules)) !== JSON.stringify(normalize(expectedRules))) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Права уже изменились. Откройте окно заново.');
      }
    }
    await model.upsert({ id, rules }, { transaction });
  }

  private key(section: DocumentSection, companyId: string | null) {
    return `${section}:${companyId ?? 'all'}`;
  }
}
