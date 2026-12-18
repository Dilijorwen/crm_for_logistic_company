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
  type AllFilesPolicy,
  type DocumentAccessRule,
  type DocumentRight,
  type DocumentRights,
  type DocumentSection,
} from '../../contracts/processDocuments';
import { allowsSectionOperation } from '../domain/documents/DocumentAccessRules';
import { actorsByRole } from './documentRoleAccess';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

export interface DocumentSectionRulesRepository {
  read(section: DocumentSection, companyId: string | null): Promise<DocumentAccessRule[]>;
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
      section === 'allFiles' ? undefined : this.allFilesPolicy(companyId),
    ]);
    return { rules, inherited, allFiles };
  }

  private async allFilesPolicy(companyId: string | null): Promise<AllFilesPolicy | undefined> {
    const [common, local] = await Promise.all([
      this.rules.read('allFiles', null),
      companyId ? this.rules.read('allFiles', companyId) : [],
    ]);
    return common.length || local.length ? { common, local } : undefined;
  }

  async save(
    section: DocumentSection,
    companyId: string | null,
    rules: DocumentAccessRule[],
    expectedRules?: DocumentAccessRule[],
  ) {
    await this.rules.save(section, companyId, rules, expectedRules);
  }

  async allows(
    section: DocumentSection,
    companyId: string | null,
    operation: DocumentRight,
    actor: DocumentActor,
    defaults?: DocumentRights,
  ) {
    if (actor.isRoot) return true;
    let candidates = actorsByRole(actor);
    for (const part of documentSectionPath(section)) {
      const { rules, inherited, allFiles } = await this.get(part, companyId);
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
