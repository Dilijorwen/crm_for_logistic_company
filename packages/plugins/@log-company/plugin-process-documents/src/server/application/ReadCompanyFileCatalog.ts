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
import {
  defaultDocumentSectionRights,
  type DocumentAccessRule,
  type DocumentSection,
  type SectionPermissions,
} from '../../contracts/processDocuments';
import { allowsSectionOperation } from '../domain/documents/DocumentAccessRules';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { processCatalogFolders, type ProcessCatalogRow } from './ProcessCatalog';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

export type CatalogListQuery =
  | { kind: 'companies'; runId?: string }
  | { kind: 'contracts'; companyId: string; active: boolean }
  | { kind: 'runs'; companyId: string }
  | { kind: 'shipments'; companyId: string; runId?: string }
  | { kind: 'shipments'; companyId?: undefined; runId: string }
  | { kind: 'contractAttachments'; companyId: string; contractId: string };

export const catalogListPageSize = 25;

export interface CatalogCompanyVisibility {
  defaultVisible: boolean;
  exceptions: string[];
  readableOrphans?: string[];
}

export interface CatalogSectionRuleSet {
  companyId: string | null;
  section: DocumentSection;
  rules: DocumentAccessRule[];
}

interface CatalogReader {
  sectionRules(sections: readonly DocumentSection[]): Promise<CatalogSectionRuleSet[]>;
  list(
    query: CatalogListQuery,
    page: number,
    visibility?: CatalogCompanyVisibility,
  ): Promise<{ rows: CatalogItem[]; total: number }>;
  orphanRunShipments(runId: string): Promise<string[]>;
  processRows(): Promise<ProcessCatalogRow[]>;
  runFolders(companyId: string): Promise<CatalogFolder[]>;
  open(companyId: string, contractId: string, attachmentId: string): Promise<{ filename: string; content: unknown }>;
}

interface CatalogAccess {
  readableOrphans(kind: 'run' | 'shipment', ids: string[], actor: DocumentActor): Promise<string[]>;
  catalogDownload(section: 'contracts', companyId: string, actor: DocumentActor): Promise<boolean>;
  sectionPermissions(companyId: string, actor: DocumentActor): Promise<SectionPermissions>;
  assertRunAccess(runId: string, operation: 'read', actor: DocumentActor, companyId: string | null): Promise<void>;
}

export class ReadCompanyFileCatalog {
  constructor(
    private readonly reader: CatalogReader,
    private readonly access: CatalogAccess,
  ) {}

  async list(query: CatalogListQuery, page: number, actor: DocumentActor) {
    if ('runId' in query && query.runId) {
      await this.access.assertRunAccess(
        query.runId,
        'read',
        actor,
        'companyId' in query ? query.companyId ?? null : null,
      );
    }
    if (query.kind === 'companies' || !query.companyId) {
      const sections = query.kind === 'companies' && !query.runId ? catalogCompanySections : (['ved'] as const);
      const { visibility, visibleSections } = await this.companyVisibility(sections, actor);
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
        rows: result.rows.map((row) => ({ ...row, visibleSections: visibleSections(String(row.id)) })),
      };
    }
    const section = query.kind === 'contracts' || query.kind === 'contractAttachments' ? 'contracts' : 'ved';
    await this.assertSection(query.companyId, section, actor);
    const result = await this.reader.list(query, page);
    if (query.kind !== 'contractAttachments') return result;
    const canDownload = await this.access.catalogDownload('contracts', query.companyId, actor);
    return { ...result, rows: result.rows.map((item) => ({ ...item, canDownload })) };
  }

  async processFolders(actor: DocumentActor) {
    const { visibility } = await this.companyVisibility(['ved'], actor);
    if (!visibility.defaultVisible && !visibility.exceptions.length) return [];
    const exceptions = new Set(visibility.exceptions);
    const rows = await this.reader.processRows();
    const runs = new Set<string>();
    const cards = new Set<string>();
    const orphanRuns = new Set<string>();
    const orphanCards = new Set<string>();
    const assigned = new Set<string>();
    for (const { companyId, runId, shipmentId } of rows) {
      if (companyId) {
        if (runId) assigned.add(runId);
        if (visibility.defaultVisible === exceptions.has(companyId)) continue;
      } else if (!actor.isRoot) {
        if (runId) orphanRuns.add(runId);
        if (shipmentId) orphanCards.add(shipmentId);
        continue;
      }
      if (runId) runs.add(runId);
      if (shipmentId) cards.add(shipmentId);
    }
    // An unassigned owner additionally requires access to the underlying record.
    if (visibility.defaultVisible) {
      const unassigned = [...orphanRuns].filter((id) => !assigned.has(id));
      for (const id of await this.access.readableOrphans('run', unassigned, actor)) runs.add(id);
      for (const id of await this.access.readableOrphans('shipment', [...orphanCards], actor)) cards.add(id);
    }
    return processCatalogFolders(rows, runs, cards);
  }

  async runFolders(companyId: string, actor: DocumentActor) {
    await this.assertSection(companyId, 'ved', actor);
    return this.reader.runFolders(companyId);
  }

  async open(
    companyId: string,
    contractId: string,
    attachmentId: string,
    actor: DocumentActor,
    operation: 'read' | 'download' = 'download',
  ) {
    await this.assertSection(companyId, 'contracts', actor);
    if (operation === 'download' && !(await this.access.catalogDownload('contracts', companyId, actor)))
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права скачивать документы контракта.');
    return this.reader.open(companyId, contractId, attachmentId);
  }

  private async assertSection(companyId: string, section: keyof SectionPermissions['sections'], actor: DocumentActor) {
    const { sections } = await this.access.sectionPermissions(companyId, actor);
    if (!sections[section])
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к разделу компании.');
  }

  private async companyVisibility(sections: readonly DocumentSection[], actor: DocumentActor) {
    if (actor.isRoot)
      return {
        visibility: { defaultVisible: true, exceptions: [] } as CatalogCompanyVisibility,
        visibleSections: () => [...sections],
      };
    const byCompany = new Map<string | null, Map<DocumentSection, DocumentAccessRule[]>>();
    for (const { companyId, section, rules } of await this.reader.sectionRules([...sections, 'allFiles'])) {
      const entries = byCompany.get(companyId) ?? new Map<DocumentSection, DocumentAccessRule[]>();
      entries.set(section, rules);
      byCompany.set(companyId, entries);
    }
    const common = byCompany.get(null);
    const visibleSections = (companyId: string | null) =>
      sections.filter((section) =>
        allowsSectionOperation(
          common?.get(section) ?? [],
          companyId ? byCompany.get(companyId)?.get(section) ?? [] : [],
          'read',
          actor,
          defaultDocumentSectionRights(section),
          {
            common: common?.get('allFiles') ?? [],
            local: companyId ? byCompany.get(companyId)?.get('allFiles') ?? [] : [],
          },
        ),
      );
    const visible = (companyId: string | null) => visibleSections(companyId).length > 0;
    const defaultVisible = visible(null);
    const exceptions = [...byCompany.keys()].filter(
      (id): id is string => id !== null && visible(id) !== defaultVisible,
    );
    return { visibility: { defaultVisible, exceptions } as CatalogCompanyVisibility, visibleSections };
  }
}
