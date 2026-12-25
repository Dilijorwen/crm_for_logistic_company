/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CatalogFolder, CatalogItem } from '../../contracts/documentCatalog';
import { catalogCompanySections } from '../../contracts/documentCatalog';
import { allowsVedOperation, type VedRuleMap, type VedSectionPolicy } from '../../contracts/documentPermissions';
import {
  contractStatusSection,
  contractStatusSections,
  defaultDocumentSectionRights,
  type DocumentAccessRule,
  type DocumentSection,
  type SectionPermissions,
} from '../../contracts/processDocuments';
import { allowsSectionOperation } from '../domain/documents/DocumentAccessRules';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { actorsByRole } from './documentRoleAccess';
import { processCatalogFolders, type ProcessCatalogRow } from './ProcessCatalog';
import type { DocumentActor, TransactionContext } from './ports/ProcessDocumentsRepository';

export type CatalogListQuery =
  | { kind: 'companies'; runId?: string }
  | { kind: 'contracts'; companyId: string; active: boolean }
  | { kind: 'runs'; companyId: string }
  | { kind: 'shipments'; companyId: string; runId?: string }
  | { kind: 'shipments'; companyId?: undefined; runId: string }
  | { kind: 'contractAttachments'; companyId: string; contractId: string };

// The reader checks the actual status in the same snapshot as the contract and its attachments.
export type CatalogReaderQuery =
  | Exclude<CatalogListQuery, { kind: 'contractAttachments' }>
  | (Extract<CatalogListQuery, { kind: 'contractAttachments' }> & { checkAccess: (active: boolean) => boolean });

export const catalogListPageSize = 25;

export interface CatalogCompanyVisibility {
  defaultVisible: boolean;
  exceptions: string[];
  readableOrphans?: string[];
  ownerIds?: string[];
}

export interface CatalogSectionRuleSet {
  companyId: string | null;
  section: DocumentSection;
  rules: DocumentAccessRule[];
  vedRules?: DocumentAccessRule[];
}

interface CatalogReader {
  sectionRules(sections: readonly DocumentSection[]): Promise<CatalogSectionRuleSet[]>;
  vedTargets?(): Promise<VedRuleMap>;
  list(
    query: CatalogReaderQuery,
    page: number,
    visibility?: CatalogCompanyVisibility,
  ): Promise<{ rows: CatalogItem[]; total: number }>;
  orphanRunShipments(runId: string): Promise<string[]>;
  processRows(): Promise<ProcessCatalogRow[]>;
  runFolders(companyId: string, runIds?: string[]): Promise<CatalogFolder[]>;
  open(
    companyId: string,
    contractId: string,
    attachmentId: string,
    checkAccess: (active: boolean) => void,
    transaction?: TransactionContext,
  ): Promise<{ filename: string; content: unknown }>;
}

interface CatalogAccess {
  readableOrphans(kind: 'run' | 'shipment', ids: string[], actor: DocumentActor): Promise<string[]>;
  catalogDownload(
    section: (typeof contractStatusSections)[number],
    companyId: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<boolean>;
  sectionPermissions(
    companyId: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<SectionPermissions>;
  assertRunAccess(runId: string, operation: 'read', actor: DocumentActor, companyId: string | null): Promise<void>;
}

export class ReadCompanyFileCatalog {
  constructor(
    private readonly reader: CatalogReader,
    private readonly access: CatalogAccess,
  ) {}

  async list(
    query: CatalogListQuery,
    page: number,
    actor: DocumentActor,
  ): Promise<{ rows: CatalogItem[]; total: number }> {
    if ('runId' in query && query.runId) {
      await this.access.assertRunAccess(
        query.runId,
        'read',
        actor,
        'companyId' in query ? query.companyId ?? null : null,
      );
    }
    if (
      !actor.isRoot &&
      (query.kind === 'runs' || query.kind === 'shipments' || (query.kind === 'companies' && query.runId))
    ) {
      const targets = await this.reader.vedTargets?.();
      if (targets?.size) {
        const { runs, cards, companies } = await this.processOwners(
          actor,
          targets,
          'companyId' in query ? query.companyId : undefined,
          'runId' in query ? query.runId : undefined,
        );
        const ids = query.kind === 'runs' ? runs : query.kind === 'shipments' ? cards : companies;
        if (!ids.size) return { rows: [], total: 0 };
        return this.reader.list(query, page, { defaultVisible: true, exceptions: [], ownerIds: [...ids] });
      }
    }
    if (query.kind === 'companies' || (query.kind === 'shipments' && !query.companyId)) {
      const sections = query.kind === 'companies' && !query.runId ? catalogCompanySections : (['ved'] as const);
      const { visibility, visibleSections, hiddenContractStatuses } = await this.companyVisibility(sections, actor);
      if (query.kind === 'shipments' && query.runId && visibility.defaultVisible && !actor.isRoot) {
        visibility.readableOrphans = await this.access.readableOrphans(
          'shipment',
          await this.reader.orphanRunShipments(query.runId),
          actor,
        );
      }
      const result = await this.reader.list(query, page, visibility);
      if (query.kind !== 'companies' || query.runId) return result;
      return {
        ...result,
        rows: result.rows.map((row) => {
          const id = String(row.id);
          const visible = visibleSections(id);
          const hidden = visible.includes('contracts') ? hiddenContractStatuses(id) : [];
          return { ...row, visibleSections: visible, ...(hidden.length ? { hiddenContractStatuses: hidden } : {}) };
        }),
      };
    }
    if (query.kind === 'contractAttachments') {
      const checkAccess = await this.contractAccess(query.companyId, actor, 'list');
      return this.reader.list({ ...query, checkAccess }, page);
    }
    if (query.kind === 'contracts') {
      const sections = await this.assertSection(query.companyId, 'contracts', actor);
      this.assertStatus(sections, query.active);
    } else await this.assertSection(query.companyId, 'ved', actor);
    return this.reader.list(query, page);
  }

  async processFolders(actor: DocumentActor) {
    const targets = actor.isRoot ? undefined : await this.reader.vedTargets?.();
    const { rows, runs, cards } = await this.processOwners(actor, targets ?? new Map());
    return processCatalogFolders(rows, runs, cards);
  }

  private async processOwners(actor: DocumentActor, targets: VedRuleMap, companyFilter?: string, runFilter?: string) {
    const { visibility, vedPolicy } = await this.companyVisibility(['ved'], actor);
    const companies = new Set<string>();
    const runs = new Set<string>();
    const cards = new Set<string>();
    if (!visibility.defaultVisible && !visibility.exceptions.length && !targets.size)
      return { rows: [], runs, cards, companies };
    const rows = await this.reader.processRows();
    const links = new Map<string, ProcessCatalogRow[]>();
    for (const row of rows) {
      if (!row.shipmentId) continue;
      const entries = links.get(row.shipmentId) ?? [];
      entries.push(row);
      links.set(row.shipmentId, entries);
    }
    const orphanRuns = new Set<string>();
    const orphanCards = new Set<string>();
    const checkedCards = new Set<string>();
    const assigned = new Set<string>();
    for (const { companyId, runId, shipmentId, processNumber } of rows) {
      if ((companyFilter && companyId !== companyFilter) || (runFilter && runFilter !== runId)) continue;
      const policy = vedPolicy(companyId);
      if (runId && companyId) assigned.add(runId);
      if (runId && allowsVedOperation(policy, [{ processNumber, runId, shipmentId: null }], targets, 'read', actor)) {
        if (companyId) companies.add(companyId);
        if (companyId || actor.isRoot) runs.add(runId);
        else orphanRuns.add(runId);
      }
      if (!shipmentId || checkedCards.has(shipmentId)) continue;
      checkedCards.add(shipmentId);
      if (allowsVedOperation(policy, links.get(shipmentId) ?? [], targets, 'read', actor)) {
        if (companyId || actor.isRoot) cards.add(shipmentId);
        else orphanCards.add(shipmentId);
      }
    }
    // An unassigned owner additionally requires access to the underlying record.
    if (orphanRuns.size || orphanCards.size) {
      const unassigned = [...orphanRuns].filter((id) => !assigned.has(id));
      for (const id of await this.access.readableOrphans('run', unassigned, actor)) runs.add(id);
      for (const id of await this.access.readableOrphans('shipment', [...orphanCards], actor)) cards.add(id);
    }
    return { rows, runs, cards, companies };
  }

  async runFolders(companyId: string, actor: DocumentActor) {
    const targets = actor.isRoot ? undefined : await this.reader.vedTargets?.();
    if (targets?.size) {
      const { runs } = await this.processOwners(actor, targets, companyId);
      return runs.size ? this.reader.runFolders(companyId, [...runs]) : [];
    }
    await this.assertSection(companyId, 'ved', actor);
    return this.reader.runFolders(companyId);
  }

  async open(
    companyId: string,
    contractId: string,
    attachmentId: string,
    actor: DocumentActor,
    operation: 'read' | 'download' = 'download',
    transaction?: TransactionContext,
  ) {
    return this.reader.open(
      companyId,
      contractId,
      attachmentId,
      await this.contractAccess(companyId, actor, operation, transaction),
      transaction,
    );
  }

  private assertStatus(sections: SectionPermissions['sections'], active: boolean) {
    if (sections[contractStatusSection(active)] === false)
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к документам этого контракта.');
  }

  private async contractAccess(
    companyId: string,
    actor: DocumentActor,
    operation: 'list' | 'read' | 'download',
    transaction?: TransactionContext,
  ) {
    const sections = await this.assertSection(companyId, 'contracts', actor, transaction);
    const downloadable = new Set<DocumentSection>();
    if (operation !== 'read') {
      await Promise.all(
        contractStatusSections.map(async (section) => {
          if (
            sections[section] !== false &&
            (await this.access.catalogDownload(section, companyId, actor, transaction))
          )
            downloadable.add(section);
        }),
      );
    }
    return (active: boolean) => {
      this.assertStatus(sections, active);
      const canDownload = downloadable.has(contractStatusSection(active));
      if (operation === 'download' && !canDownload)
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права скачивать документы контракта.');
      return canDownload;
    };
  }

  private async assertSection(
    companyId: string,
    section: keyof SectionPermissions['sections'],
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    const { sections } = await this.access.sectionPermissions(companyId, actor, transaction);
    if (!sections[section])
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к разделу компании.');
    return sections;
  }

  private async companyVisibility(sections: readonly DocumentSection[], actor: DocumentActor) {
    if (actor.isRoot)
      return {
        visibility: { defaultVisible: true, exceptions: [] } as CatalogCompanyVisibility,
        visibleSections: () => [...sections],
        hiddenContractStatuses: () => [],
        vedPolicy: (): VedSectionPolicy => ({ common: [], local: [] }),
      };
    const byCompany = new Map<string | null, Map<DocumentSection, DocumentAccessRule[]>>();
    const legacy = new Map<string | null, DocumentAccessRule[]>();
    for (const { companyId, section, rules, vedRules } of await this.reader.sectionRules([
      ...sections,
      'allFiles',
      ...(sections.includes('contracts') ? contractStatusSections : []),
    ])) {
      if (section === 'allFiles') legacy.set(companyId, vedRules ?? rules);
      const entries = byCompany.get(companyId) ?? new Map<DocumentSection, DocumentAccessRule[]>();
      entries.set(section, rules);
      byCompany.set(companyId, entries);
    }
    const common = byCompany.get(null);
    const vedPolicy = (companyId: string | null): VedSectionPolicy => ({
      common: common?.get('ved') ?? [],
      local: companyId ? byCompany.get(companyId)?.get('ved') ?? [] : [],
      allFiles: { common: legacy.get(null) ?? [], local: companyId ? legacy.get(companyId) ?? [] : [] },
    });
    const visibleSections = (companyId: string | null) =>
      sections.filter((section) =>
        allowsSectionOperation(
          common?.get(section) ?? [],
          companyId ? byCompany.get(companyId)?.get(section) ?? [] : [],
          'read',
          actor,
          defaultDocumentSectionRights(section),
          section === 'ved'
            ? vedPolicy(companyId).allFiles
            : {
                common: common?.get('allFiles') ?? [],
                local: companyId ? byCompany.get(companyId)?.get('allFiles') ?? [] : [],
              },
        ),
      );
    const hiddenContractStatuses = (companyId: string) => {
      const local = byCompany.get(companyId);
      return contractStatusSections.filter(
        (section) =>
          !actorsByRole(actor).some(
            (candidate) =>
              allowsSectionOperation(
                common?.get('contracts') ?? [],
                local?.get('contracts') ?? [],
                'read',
                candidate,
                defaultDocumentSectionRights('contracts'),
                { common: common?.get('allFiles') ?? [], local: local?.get('allFiles') ?? [] },
              ) && allowsSectionOperation(common?.get(section) ?? [], local?.get(section) ?? [], 'read', candidate),
          ),
      );
    };
    const visible = (companyId: string | null) => visibleSections(companyId).length > 0;
    const defaultVisible = visible(null);
    const exceptions = [...byCompany.keys()].filter(
      (id): id is string => id !== null && visible(id) !== defaultVisible,
    );
    return {
      visibility: { defaultVisible, exceptions } as CatalogCompanyVisibility,
      visibleSections,
      hiddenContractStatuses,
      vedPolicy,
    };
  }
}
