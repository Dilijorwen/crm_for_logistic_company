/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  contractAreaId,
  type contractStatusSections,
  documentPatternSections,
  subsectionTitles,
  isCompanyRequestFolder,
  type DocumentSection,
  type FolderAccessConstraint,
} from '../../contracts/processDocuments';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import { folderPatternOwner } from '../domain/documents/FolderPattern';
import type { DocumentScopeService } from './DocumentScopeService';
import type { DocumentSectionAccess } from './DocumentSectionAccess';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';

type CustomsScope = Extract<DocumentScope, { mode: 'shipment' | 'run' }>;

const titles: Record<DocumentSection, string> = {
  ...subsectionTitles,
  allFiles: 'Все файлы',
  ved: 'ВЭД',
  company: 'Компания',
  corporate: 'Учредительные документы',
  permits: 'Разрешительные документы',
  contracts: 'Контракты',
  requests: 'По запросу',
};

export class GetDocumentFolderConstraints {
  constructor(
    private readonly scopes: DocumentScopeService,
    private readonly sections: DocumentSectionAccess,
    private readonly documentCompanies: (scope: CustomsScope) => Promise<Array<string | null>>,
    private readonly contractSection: (id: string) => Promise<(typeof contractStatusSections)[number]>,
  ) {}

  async execute(
    folderId: string,
    companyContext: string | null,
    actor: DocumentActor,
  ): Promise<FolderAccessConstraint[]> {
    const folder = await this.scopes.requireFolderById(folderId);
    if (folder.runId && companyContext) {
      await this.scopes.resolve({
        runId: folder.runId,
        companyId: companyContext,
        shipmentId: null,
        draftToken: null,
        operation: 'read',
        actor,
      });
    }
    const scope = await this.scopes.resolveForFolder(folder, null, 'read', actor);
    const breadcrumbs = await this.scopes.getBreadcrumbs(folderId, scope);
    const ancestors = await Promise.all(breadcrumbs.slice(0, -1).map(({ id }) => this.scopes.requireFolder(id, scope)));
    const constraints: FolderAccessConstraint[] = [];
    if (scope.mode === 'run' || scope.mode === 'shipment') {
      const companies = await this.documentCompanies(scope);
      const policies = await this.sections.vedConstraints(scope, companies);
      const readPolicies =
        scope.mode === 'run' && companyContext
          ? policies.filter((_, index) => companies[index] === companyContext)
          : policies;
      constraints.push({ type: 'section', section: 'ved', title: titles.ved, policies, readPolicies });
    } else if (scope.mode === 'company') {
      const sections = documentPatternSections(
        folderPatternOwner(scope),
        breadcrumbs.map(({ title }) => title),
      );
      const contractId = contractAreaId(scope.companyArea);
      if (contractId) sections.push(await this.contractSection(contractId));
      constraints.push(...(await this.companyConstraints(scope.companyId, sections)));
    }
    for (const ancestor of ancestors) {
      if (ancestor?.grants)
        constraints.push({ type: 'folder', folderId: ancestor.id, title: ancestor.title, grants: ancestor.grants });
    }
    constraints.push(
      ...(await this.scopes.folderPatternConstraints(
        scope,
        breadcrumbs.map(({ title }) => title),
      )),
    );
    return constraints;
  }

  async virtualCorporate(
    companyId: string,
    parentFolderId: string | null,
    actor: DocumentActor,
  ): Promise<FolderAccessConstraint[]> {
    const scope = await this.scopes.resolve({
      companyId,
      companyArea: 'company',
      shipmentId: null,
      draftToken: null,
      operation: 'read',
      actor,
    });
    const parent = await this.scopes.requireFolder(parentFolderId, scope);
    if (parent && (parent.parentFolderId !== null || !isCompanyRequestFolder(parent.title))) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Неверная родительская папка.');
    }
    const constraints = await this.companyConstraints(companyId, ['company', 'requests', 'corporate']);
    if (parent?.grants)
      constraints.push({ type: 'folder', folderId: parent.id, title: parent.title, grants: parent.grants });
    constraints.push(
      ...(await this.scopes.folderPatternConstraints(scope, [
        parent?.title ?? companyRequestFolderTitle,
        companyRequestFolderTypes.our_companies,
      ])),
    );
    return constraints;
  }

  private async companyConstraints(companyId: string, sections: DocumentSection[]): Promise<FolderAccessConstraint[]> {
    return Promise.all(
      sections.map(async (section) => ({
        type: 'section',
        section,
        title: titles[section],
        policies: [await this.sections.get(section, companyId)],
      })),
    );
  }
}
