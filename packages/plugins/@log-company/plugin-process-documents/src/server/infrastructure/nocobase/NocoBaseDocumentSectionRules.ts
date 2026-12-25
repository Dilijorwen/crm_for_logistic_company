/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import { Op, type Database, type Model, type Transaction } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import type { VedLink } from '../../../contracts/documentPermissions';
import type { TransactionContext } from '../../application/ports/ProcessDocumentsRepository';
import type { Plugin } from '@nocobase/server';
import {
  documentRecordId,
  documentRights,
  documentSections,
  isVedRuleTarget,
  isDocumentSubsection,
  type SectionAccessResponse,
} from '../../../contracts/processDocuments';
import type { DocumentAccessRule, DocumentSection, VedRuleTarget } from '../../../contracts/processDocuments';
import type { DocumentSectionRulesRepository } from '../../application/DocumentSectionAccess';
import type { CatalogSectionRuleSet } from '../../application/ReadCompanyFileCatalog';
import type { AccessJournalRules } from '../../application/ReadDocumentAccessJournal';
import { documentSectionRulesCollection } from '../../collections/processDocumentSectionRules';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { readProcessRows } from './readProcessRows';

// Old allFiles rows affected both trees. Keep them intact and shadow each branch
// independently on first edit, including an explicit empty replacement.
export function indexSectionRules(rows: Model[]) {
  const sections: CatalogSectionRuleSet[] = [];
  const targets = new Map<VedRuleTarget, DocumentAccessRule[]>();
  const roots = new Map<string | null, Map<string, DocumentAccessRule[]>>();
  for (const row of rows) {
    const id = String(row.get('id'));
    const rules: DocumentAccessRule[] = row.get('rules');
    if (id.startsWith('vedTarget:')) {
      const target = id.slice('vedTarget:'.length);
      if (rules.length && isVedRuleTarget(target)) targets.set(target, rules);
      continue;
    }
    const [name, scope, extra] = id.split(':');
    const companyId = scope === 'all' ? null : documentRecordId(scope);
    if (companyId === undefined || extra !== undefined) continue;
    if (['allFiles', 'companyFiles', 'vedLegacy'].includes(name)) {
      const values = roots.get(companyId) ?? new Map<string, DocumentAccessRule[]>();
      values.set(name, rules);
      roots.set(companyId, values);
      continue;
    }
    const section = documentSections.find((value) => value === name);
    if (section && rules.length) sections.push({ section, companyId, rules });
  }
  for (const [companyId, values] of roots) {
    const legacy = values.get('allFiles') ?? [];
    sections.push({
      section: 'allFiles',
      companyId,
      rules: values.get('companyFiles') ?? legacy,
      vedRules: values.get('vedLegacy') ?? legacy,
    });
  }
  return { sections, targets };
}

export async function readVedTargets(db: Database, transaction?: Transaction, relevant?: Set<VedRuleTarget>) {
  const rows = await db.getCollection(documentSectionRulesCollection).model.findAll({
    attributes: ['id', 'rules'],
    where: { id: relevant ? Array.from(relevant, (target) => `vedTarget:${target}`) : { [Op.like]: 'vedTarget:%' } },
    transaction,
  });
  return indexSectionRules(rows).targets;
}

function previousKey(id: string) {
  if (id.startsWith('companyFiles:') || id.startsWith('vedLegacy:')) return 'allFiles:' + id.split(':')[1];
}

function ruleSignature({ kind, subject, rights }: DocumentAccessRule) {
  return JSON.stringify([kind, subject, ...documentRights.map((right) => rights[right])]);
}

export class NocoBaseDocumentSectionRules implements DocumentSectionRulesRepository, AccessJournalRules {
  constructor(private readonly plugin: Plugin) {}

  // One consistent read for the whole company window, including status folders.
  async sectionPolicies(companyId: string | null, tx?: TransactionContext) {
    const keys = new Set<string>();
    for (const id of companyId ? [null, companyId] : [null]) {
      for (const section of documentSections) keys.add(this.key(section, id));
      keys.add(`allFiles:${id ?? 'all'}`);
      keys.add(`vedLegacy:${id ?? 'all'}`);
    }
    const rows = await this.plugin.db.getCollection(documentSectionRulesCollection).model.findAll({
      attributes: ['id', 'rules'],
      where: { id: [...keys] },
      transaction: tx as Transaction | undefined,
    });
    const data = new Map<string, DocumentAccessRule[]>(rows.map((row) => [String(row.get('id')), row.get('rules')]));
    const read = (id: string) => data.get(id) ?? data.get(previousKey(id) ?? '') ?? [];
    const policies = new Map<DocumentSection, SectionAccessResponse>();
    for (const section of documentSections) {
      const root = section === 'ved' ? 'vedLegacy' : 'companyFiles';
      const allFiles =
        section === 'allFiles' || isDocumentSubsection(section)
          ? undefined
          : {
              common: read(root + ':all'),
              local: companyId ? read(root + ':' + companyId) : [],
            };
      policies.set(section, {
        rules: read(this.key(section, companyId)),
        inherited: companyId ? read(this.key(section, null)) : [],
        allFiles,
      });
    }
    return policies;
  }

  async read(
    section: DocumentSection,
    companyId: string | null,
    tx?: TransactionContext,
  ): Promise<DocumentAccessRule[]> {
    return this.readKey(this.key(section, companyId), tx as Transaction | undefined);
  }

  readLegacyAllFiles(companyId: string | null, tx?: TransactionContext) {
    return this.readKey(`vedLegacy:${companyId ?? 'all'}`, tx as Transaction | undefined);
  }

  async vedTargets() {
    // Historical entries stay in the administrator's journal but never open the tab.
    const db = this.plugin.db;
    const rows = await db.getCollection(documentSectionRulesCollection).model.findAll({
      attributes: ['id', 'rules'],
      where: { id: { [Op.like]: 'vedTarget:process:%' } },
    });
    const { targets } = indexSectionRules(rows);
    if (!targets.size) return targets;
    const active = await db.sequelize.query<{ number: number }>(
      'SELECT DISTINCT trip_number AS number FROM logistics_trip_memberships WHERE trip_number IN (:numbers)',
      {
        type: QueryTypes.SELECT,
        replacements: { numbers: Array.from(targets.keys(), (target) => Number(target.split(':')[1])) },
      },
    );
    const live = new Set(active.map((row) => `process:${row.number}`));
    for (const target of targets.keys()) if (!live.has(target)) targets.delete(target);
    return targets;
  }

  private async readKey(id: string, transaction?: Transaction): Promise<DocumentAccessRule[]> {
    const model = this.plugin.db.getCollection(documentSectionRulesCollection).model;
    const old = previousKey(id);
    if (!old) return (await model.findByPk(id, { transaction }))?.get('rules') ?? [];
    const records = await model.findAll({ attributes: ['id', 'rules'], where: { id: [id, old] }, transaction });
    const byId = new Map(records.map((row) => [row.get('id'), row.get('rules')]));
    return byId.get(id) ?? byId.get(old) ?? [];
  }

  async vedRules(owner: { runId?: string; shipmentId?: string }, transaction?: TransactionContext) {
    const tx = transaction as Transaction | undefined;
    const db = this.plugin.db;
    // Until the first targeted rule we only need the historic section checks.
    const exists = await db.getCollection(documentSectionRulesCollection).model.findOne({
      attributes: ['id'],
      where: { id: { [Op.like]: 'vedTarget:%' } },
      transaction: tx,
    });
    if (!exists) return;
    const rows = await readProcessRows(db, owner, tx);
    const relevant = new Set<VedRuleTarget>();
    const shipmentId = owner.shipmentId ? rows[0]?.shipmentId ?? null : null;
    if (shipmentId) relevant.add('shipments').add(`shipment:${shipmentId}`);
    const links: VedLink[] = [];
    const runs = new Set<string | null>();
    for (const { processNumber, runId } of rows) {
      if (runs.has(runId)) continue;
      runs.add(runId);
      if (processNumber) relevant.add(`process:${processNumber}`);
      if (runId) relevant.add('runs').add(`run:${runId}`);
      links.push({ processNumber, runId, shipmentId });
    }
    const targets = await readVedTargets(db, tx, relevant);
    return { targets, links };
  }

  async readJournal(patternKeys: string[]) {
    const ids = new Map(patternKeys.map((key) => [this.patternId(key), key]));
    const patterns = new Map<string, DocumentAccessRule[]>();
    const rows = await this.plugin.db.getCollection(documentSectionRulesCollection).model.findAll({
      attributes: ['id', 'rules'],
      order: [['id', 'ASC']],
    });
    for (const row of rows) {
      const id = String(row.get('id'));
      const rules: DocumentAccessRule[] = row.get('rules');
      if (!rules.length) continue;
      const key = ids.get(id);
      if (key) patterns.set(key, rules);
    }
    const { sections, targets } = indexSectionRules(rows);
    const legacyAllFiles = sections.flatMap(({ companyId, vedRules }) =>
      vedRules?.length ? [{ companyId, rules: vedRules }] : [],
    );
    const ved = { legacyAllFiles, rules: Array.from(targets, ([target, rules]) => ({ target, rules })) };
    return {
      sections: sections.flatMap(({ section, companyId, rules }) =>
        rules.length ? [{ section, companyId, rules }] : [],
      ),
      patterns,
      ...(targets.size || legacyAllFiles.length ? { ved } : {}),
    };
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

  async saveVed(
    target: VedRuleTarget,
    rules: DocumentAccessRule[],
    expectedRules: DocumentAccessRule[],
    transaction: TransactionContext,
  ) {
    const tx = transaction as Transaction;
    const [type, id] = target.split(':');
    if (!isVedRuleTarget(target)) throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Неизвестная папка ВЭД.');
    // A departed owner can leave historical entries. Permit removal of those entries only.
    const removing =
      rules.length < expectedRules.length &&
      rules.every((rule) => expectedRules.some((previous) => ruleSignature(previous) === ruleSignature(rule)));
    if (!removing && type === 'process') {
      const rows = await this.plugin.db.sequelize.query(
        'SELECT 1 FROM logistics_trip_memberships WHERE trip_number = :id LIMIT 1',
        { type: QueryTypes.SELECT, replacements: { id }, transaction: tx },
      );
      if (!rows.length) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Процесс не найден.');
    } else if (!removing && (type === 'run' || type === 'shipment')) {
      const owner = await this.plugin.db.getRepository(type === 'run' ? 'transport_runs' : 'shipments').findOne({
        filterByTk: id,
        fields: ['id'],
        transaction: tx,
      });
      if (!owner) throw new ProcessDocumentsError('OWNER_NOT_FOUND', 'Папка ВЭД не найдена.');
    }
    const key = type === 'legacy' ? `vedLegacy:${id}` : `vedTarget:${target}`;
    await this.saveRules(key, rules, expectedRules, tx);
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
      const old = previousKey(id);
      const record =
        (await model.findByPk(id, { transaction })) ?? (old ? await model.findByPk(old, { transaction }) : undefined);
      const currentRules: DocumentAccessRule[] = record?.get('rules') ?? [];
      if (id.startsWith('vedLegacy:') && !currentRules.length)
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Прежнее правило ВЭД отсутствует.');
      if (JSON.stringify(currentRules.map(ruleSignature)) !== JSON.stringify(expectedRules.map(ruleSignature))) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Права уже изменились. Откройте окно заново.');
      }
    }
    await model.upsert({ id, rules }, { transaction });
  }

  private key(section: DocumentSection, companyId: string | null) {
    return `${section === 'allFiles' ? 'companyFiles' : section}:${companyId ?? 'all'}`;
  }
}
