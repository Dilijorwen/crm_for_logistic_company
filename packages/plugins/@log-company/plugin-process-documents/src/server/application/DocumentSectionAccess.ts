/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  defaultDocumentSectionRights,
  documentSectionPath,
  documentFileSections,
  documentSubsections,
  type SectionPermissions,
  isDocumentSubsection,
  type AllFilesPolicy,
  type DocumentAccessRule,
  type DocumentRight,
  type DocumentRights,
  type DocumentSection,
  type SectionAccessResponse,
  type VedRuleTarget,
} from '../../contracts/processDocuments';
import { allowsVedOperation, type VedLink, type VedRuleMap } from '../../contracts/documentPermissions';
import { allowsSectionOperation } from '../domain/documents/DocumentAccessRules';
import { actorsByRole } from './documentRoleAccess';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentActor, TransactionContext } from './ports/ProcessDocumentsRepository';

type VedOwner = { runId: string } | { shipmentId: string };

export interface DocumentSectionRulesRepository {
  read(section: DocumentSection, companyId: string | null): Promise<DocumentAccessRule[]>;
  sectionPolicies?(companyId: string | null): Promise<ReadonlyMap<DocumentSection, SectionAccessResponse>>;
  readLegacyAllFiles?(companyId: string | null): Promise<DocumentAccessRule[]>;
  vedRules?(
    owner: VedOwner,
    transaction?: TransactionContext,
  ): Promise<{ targets: VedRuleMap; links: VedLink[] } | undefined>;
  vedTargets?(): Promise<VedRuleMap>;
  save(
    section: DocumentSection,
    companyId: string | null,
    rules: DocumentAccessRule[],
    expectedRules?: DocumentAccessRule[],
  ): Promise<void>;
}

export class DocumentSectionAccess {
  constructor(private readonly rules: DocumentSectionRulesRepository) {}

  async get(section: DocumentSection, companyId: string | null) {
    const [rules, inherited, allFiles] = await Promise.all([
      this.rules.read(section, companyId),
      companyId ? this.rules.read(section, null) : [],
      section === 'allFiles' || isDocumentSubsection(section)
        ? undefined
        : this.allFilesPolicy(companyId, section === 'ved'),
    ]);
    return { rules, inherited, allFiles };
  }

  private async allFilesPolicy(companyId: string | null, ved: boolean): Promise<AllFilesPolicy | undefined> {
    const read = (id: string | null) =>
      ved && this.rules.readLegacyAllFiles ? this.rules.readLegacyAllFiles(id) : this.rules.read('allFiles', id);
    const [common, local] = await Promise.all([read(null), companyId ? read(companyId) : []]);
    return common.length || local.length ? { common, local } : undefined;
  }

  async vedConstraints(owner: VedOwner, companyIds: (string | null)[]): Promise<SectionAccessResponse[]> {
    const scope = await this.rules.vedRules?.(owner);
    const targets = new Set<VedRuleTarget>();
    for (const { processNumber, runId, shipmentId } of scope?.links ?? []) {
      if (processNumber) targets.add(`process:${processNumber}`);
      if (runId) targets.add('runs').add(`run:${runId}`);
      if (shipmentId) targets.add('shipments').add(`shipment:${shipmentId}`);
    }
    const ved = scope && {
      links: scope.links,
      rules: Array.from(targets).flatMap((target) => {
        const rules = scope.targets.get(target);
        return rules ? [{ target, rules }] : [];
      }),
    };
    return Promise.all(
      companyIds.map(async (id) => {
        const policy = await this.get('ved', id);
        if (!ved) return policy;
        return id ? { ...policy, ved } : { ...policy, rules: [], inherited: policy.rules, ved };
      }),
    );
  }

  async allowsVed(
    owner: VedOwner,
    companyId: string | null,
    operation: DocumentRight,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    if (actor.isRoot) return true;
    const scope = await this.rules.vedRules?.(owner, transaction);
    if (!scope) return this.allows('ved', companyId, operation, actor);
    const { rules, inherited, allFiles } = await this.get('ved', companyId);
    const policy = { common: companyId ? inherited : rules, local: companyId ? rules : [], allFiles };
    return allowsVedOperation(policy, scope.links, scope.targets, operation, actor);
  }

  async assertVed(
    owner: VedOwner,
    companyId: string | null,
    operation: DocumentRight,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    if (!(await this.allowsVed(owner, companyId, operation, actor, transaction))) {
      throw new ProcessDocumentsError(
        'DOCUMENT_ACCESS_DENIED',
        operation === 'write'
          ? 'У вас нет права загружать документы в разделе ВЭД.'
          : 'Нет доступа к документам этого раздела.',
      );
    }
  }

  // Used for the tab only. Records and their parent links are checked independently.
  async hasVedProcessGrant(actor: DocumentActor) {
    const targets = await this.rules.vedTargets?.();
    if (!targets?.size) return false;
    const { rules, allFiles } = await this.get('ved', null);
    for (const key of targets.keys()) {
      if (!key.startsWith('process:')) continue;
      const link = { processNumber: Number(key.split(':')[1]), runId: null, shipmentId: null };
      if (allowsVedOperation({ common: rules, local: [], allFiles }, [link], targets, 'read', actor)) return true;
    }
    return false;
  }

  async save(
    section: DocumentSection,
    companyId: string | null,
    rules: DocumentAccessRule[],
    expectedRules?: DocumentAccessRule[],
  ) {
    await this.rules.save(section, companyId, rules, expectedRules);
  }

  async visibleSections(companyId: string | null, actor: DocumentActor) {
    const snapshot = actor.isRoot ? undefined : await this.rules.sectionPolicies?.(companyId);
    const sections = [...documentFileSections, ...(companyId ? documentSubsections : [])];
    const visible = await Promise.all(
      sections.map(
        async (section) =>
          [section, await this.allows(section, companyId, 'read', actor, undefined, snapshot)] as const,
      ),
    );
    const permissions = Object.fromEntries(visible) as SectionPermissions['sections'];
    if (!companyId && !permissions.ved) permissions.ved = await this.hasVedProcessGrant(actor);
    return permissions;
  }

  async allows(
    section: DocumentSection,
    companyId: string | null,
    operation: DocumentRight,
    actor: DocumentActor,
    defaults?: DocumentRights,
    snapshot?: ReadonlyMap<DocumentSection, SectionAccessResponse>,
  ) {
    if (actor.isRoot) return true;
    let candidates = actorsByRole(actor);
    for (const part of documentSectionPath(section)) {
      const { rules, inherited, allFiles } = snapshot?.get(part) ?? (await this.get(part, companyId));
      candidates = candidates.filter((candidate) =>
        allowsSectionOperation(
          companyId ? inherited : rules,
          companyId ? rules : [],
          operation,
          candidate,
          part === section && defaults ? defaults : defaultDocumentSectionRights(part),
          allFiles,
        ),
      );
      if (!candidates.length) return false;
    }
    return true;
  }

  async assert(
    section: DocumentSection,
    companyId: string | null,
    operation: DocumentRight,
    actor: DocumentActor,
    defaults?: DocumentRights,
  ) {
    if (!(await this.allows(section, companyId, operation, actor, defaults))) {
      const message =
        operation === 'write' && section === 'ved'
          ? 'У вас нет права загружать документы в разделе ВЭД.'
          : 'Нет доступа к документам этого раздела.';
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', message);
    }
  }
}
