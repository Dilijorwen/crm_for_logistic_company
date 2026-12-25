/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { permitWorkspaceSection } from '../../contracts/catalogFolders';
import type { CatalogFolder, CatalogItem } from '../../contracts/documentCatalog';
import type { SectionPermissions } from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

const workspaceRules = { active: 'permitsWorking', archived: 'permitsArchive', resumed: 'permitsRenewed' } as const;
export type PermitSection = (typeof workspaceRules)[keyof typeof workspaceRules];

export function permitSection(workspace: unknown, status: unknown): PermitSection {
  return workspaceRules[permitWorkspaceSection(workspace, status)];
}

export function permitGroupSection(id: string) {
  // В старых базах без workspace_section первым уровнем остаётся статус.
  return permitSection(id, id);
}

interface PermitCatalogAccess {
  sectionPermissions(companyId: string, actor: DocumentActor): Promise<SectionPermissions>;
  permitCatalogSection(companyId: string, permitId: string, actor: DocumentActor): Promise<PermitSection>;
  catalogDownload(section: PermitSection, companyId: string, actor: DocumentActor): Promise<boolean>;
}

export interface PermitCatalogReader {
  folders(companyId: string): Promise<CatalogFolder[]>;
  files(companyId: string, permitId: string, section: PermitSection): Promise<CatalogItem[]>;
  open(
    companyId: string,
    permitId: string,
    attachmentId: string,
    section: PermitSection,
  ): Promise<{ filename: string; content: unknown }>;
}

export class ReadPermitCatalog {
  constructor(
    private readonly reader: PermitCatalogReader,
    private readonly access: PermitCatalogAccess,
  ) {}

  async folders(companyId: string, actor: DocumentActor) {
    const { sections } = await this.access.sectionPermissions(companyId, actor);
    if (!sections.permits) throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к разделу компании.');
    const groups = await this.reader.folders(companyId);
    return groups.filter(({ id }) => sections[permitGroupSection(id)] !== false);
  }

  async files(companyId: string, permitId: string, actor: DocumentActor) {
    const section = await this.access.permitCatalogSection(companyId, permitId, actor);
    const canDownload = await this.access.catalogDownload(section, companyId, actor);
    return (await this.reader.files(companyId, permitId, section)).map((item) => ({ ...item, canDownload }));
  }

  async open(
    companyId: string,
    permitId: string,
    attachmentId: string,
    actor: DocumentActor,
    operation: 'read' | 'download' = 'download',
  ) {
    const section = await this.access.permitCatalogSection(companyId, permitId, actor);
    if (operation === 'download' && !(await this.access.catalogDownload(section, companyId, actor)))
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права скачивать разрешительные документы.');
    return this.reader.open(companyId, permitId, attachmentId, section);
  }
}
