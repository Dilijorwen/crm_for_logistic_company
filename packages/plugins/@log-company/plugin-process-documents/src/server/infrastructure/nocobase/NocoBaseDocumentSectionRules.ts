/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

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
    const db = this.plugin.db;
    const model = db.getCollection(documentSectionRulesCollection).model;
    await db.sequelize.transaction(async (transaction) => {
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
          throw new ProcessDocumentsError(
            'DOCUMENT_ACCESS_CONFLICT',
            'Права раздела уже изменились. Откройте окно заново.',
          );
        }
      }
      await model.upsert({ id, rules }, { transaction });
    });
  }

  private key(section: DocumentSection, companyId: string | null) {
    return `${section}:${companyId ?? 'all'}`;
  }
}
