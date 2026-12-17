/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { catalogNodeTitle, type CatalogFolder, type CatalogItem } from '../../contracts/documentCatalog';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  type CompanyRequestFolderName,
  type SectionPermissions,
} from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DownloadProcessDocument } from './DownloadProcessDocument';
import type { ListProcessDocuments, ListProcessDocumentsInput } from './ListProcessDocuments';
import type { CatalogListQuery, ReadCompanyFileCatalog } from './ReadCompanyFileCatalog';
import type { ReadPermitCatalog } from './ReadPermitCatalog';
import type { DocumentActor, DocumentFileProperties, ProcessDocumentRecord } from './ports/ProcessDocumentsRepository';

type Scope = Omit<ListProcessDocumentsInput, 'actor' | 'draftToken' | 'folderId'>;
export interface DriveDestination extends Scope {
  folderId: string | null;
  pendingFolders: string[];
}

interface Entry {
  title: string;
  modified?: Date | string | null;
  change?: { id: string; canRename: boolean; canDelete: boolean };
}

export interface DriveFolder extends Entry {
  kind: 'folder';
  list(): Promise<DriveListing>;
}

export interface DriveFile extends Entry {
  kind: 'file';
  id: string;
  size?: number;
  mimeType?: string;
  fileProperties?: DocumentFileProperties;
  replace?: ProcessDocumentRecord;
  open(): Promise<{ content: unknown; size?: number }>;
}

export type DriveEntry = DriveFolder | DriveFile;

export interface DriveListing {
  entries: DriveEntry[];
  destination?: DriveDestination;
}

interface CatalogActions {
  companyFileCatalog: Pick<ReadCompanyFileCatalog, 'list' | 'runFolders' | 'open'>;
  permitCatalog: Pick<ReadPermitCatalog, 'folders' | 'files' | 'open'>;
  list: Pick<ListProcessDocuments, 'execute'>;
  download: Pick<DownloadProcessDocument, 'execute'>;
}

function folder(title: string, list: DriveFolder['list']): DriveFolder {
  return { kind: 'folder', title, list };
}

// A drive is scoped to one request. Every step resolves against the current user's catalogue.
export class DocumentDrive {
  constructor(
    private readonly actions: CatalogActions,
    private readonly sectionPermissions: (companyId: string, actor: DocumentActor) => Promise<SectionPermissions>,
    private readonly actor: DocumentActor,
  ) {}

  root(): DriveFolder {
    const companies = folder(catalogNodeTitle({ type: 'catalog' }), async () => ({
      entries: (await this.all({ kind: 'companies' })).map((company) =>
        folder(company.title, () => this.company(company)),
      ),
    }));
    return folder('CRM', async () => ({ entries: [companies] }));
  }

  private async all(query: CatalogListQuery) {
    const items: CatalogItem[] = [];
    for (let page = 1; ; page++) {
      const { rows, total } = await this.actions.companyFileCatalog.list(query, page, this.actor);
      items.push(...rows);
      if (!rows.length || items.length >= total) return items;
    }
  }

  private async company(company: CatalogItem): Promise<DriveListing> {
    const companyId = String(company.id);
    const { sections } = await this.sectionPermissions(companyId, this.actor);
    const entries: DriveEntry[] = [];
    if (sections.ved) {
      entries.push(
        folder(catalogNodeTitle({ type: 'customs', company }), async () => {
          const groups = await this.actions.companyFileCatalog.runFolders(companyId, this.actor);
          return {
            entries: [
              ...this.groups(company, 'runGroup', groups),
              folder(catalogNodeTitle({ type: 'unassigned', company }), () => this.shipments(companyId)),
            ],
          };
        }),
      );
    }
    if (sections.permits) {
      entries.push(
        folder(catalogNodeTitle({ type: 'permits', company }), async () => {
          const groups = await this.actions.permitCatalog.folders(companyId, this.actor);
          return this.scoped(
            { companyId, companyArea: 'permits', shipmentId: null },
            null,
            this.groups(company, 'permitGroup', groups),
          );
        }),
      );
    }
    if (sections.contracts) {
      entries.push(
        folder(catalogNodeTitle({ type: 'contracts', company }), async () => ({
          entries: [true, false].map((active) =>
            folder(catalogNodeTitle({ type: 'contractStatus', company, active }), async () => ({
              entries: (await this.all({ kind: 'contracts', companyId, active })).map((contract) =>
                folder(contract.title, () => this.contract(company, contract)),
              ),
            })),
          ),
        })),
      );
    }
    if (!sections.company) return { entries };
    return this.scoped({ companyId, companyArea: 'company', shipmentId: null }, null, entries);
  }

  private async contract(company: CatalogItem, contract: CatalogItem): Promise<DriveListing> {
    const companyId = String(company.id);
    const contractId = String(contract.id);
    const files = await this.all({ kind: 'contractAttachments', companyId, contractId });
    const agreements = folder(catalogNodeTitle({ type: 'agreements', company, contract }), () =>
      this.scoped({ companyId, companyArea: `contract:${contractId}`, shipmentId: null }, null),
    );
    return {
      entries: [
        agreements,
        ...files.map((item) =>
          this.attachment(item, () =>
            this.actions.companyFileCatalog.open(companyId, contractId, String(item.id), this.actor),
          ),
        ),
      ],
    };
  }

  private attachment(item: CatalogItem, open: DriveFile['open']): DriveFile {
    return {
      kind: 'file',
      id: 'attachment:' + item.id,
      title: item.title,
      modified: item.createdAt,
      size: item.file_size,
      open,
    };
  }

  private groups(company: CatalogItem, type: 'runGroup' | 'permitGroup', groups: CatalogFolder[]): DriveFolder[] {
    const companyId = String(company.id);
    return groups.map((group) =>
      folder(catalogNodeTitle({ type, company, folder: group }), async () => {
        const entries: DriveEntry[] = this.groups(company, type, group.children ?? []);
        for (const owner of group.attachments ?? []) {
          const permitId = String(owner);
          const files = await this.actions.permitCatalog.files(companyId, permitId, this.actor);
          for (const item of files) {
            entries.push(
              this.attachment(item, () =>
                this.actions.permitCatalog.open(companyId, permitId, String(item.id), this.actor),
              ),
            );
          }
        }
        for (const run of group.items ?? []) {
          const runId = String(run.id);
          entries.push(
            folder(run.title, async () => {
              const shipments = await this.shipments(companyId, runId);
              return this.scoped({ runId, companyId, shipmentId: null }, null, shipments.entries);
            }),
          );
        }
        return { entries };
      }),
    );
  }

  private async shipments(companyId: string, runId?: string): Promise<DriveListing> {
    const shipments = await this.all({ kind: 'shipments', companyId, runId });
    return {
      entries: shipments.map((item) => folder(item.title, () => this.scoped({ shipmentId: String(item.id) }, null))),
    };
  }

  private async scoped(scope: Scope, folderId: string | null, entries: DriveEntry[] = []): Promise<DriveListing> {
    const input = { ...scope, actor: this.actor, draftToken: null, folderId };
    const result = entries.length
      ? await this.actions.list.execute(input, true)
      : await this.actions.list.execute(input);
    // The browser can fall back to the root when a folder disappears. A filesystem path cannot.
    if (folderId && result.currentFolder?.id !== folderId) {
      throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка не найдена.');
    }
    const editable = scope.companyArea === 'company' || scope.companyArea?.startsWith('contract:');
    const destination =
      editable && result.permissions.canWrite ? { ...scope, folderId, pendingFolders: [] } : undefined;
    for (const child of result.folders) {
      entries.push({
        ...folder(child.title, () => this.scoped(scope, child.id)),
        modified: child.updatedAt ?? child.createdAt,
        change: editable ? { id: child.id, canRename: child.canRename, canDelete: child.canDelete } : undefined,
      });
    }
    const corporate = companyRequestFolderTypes.our_companies;
    const pending = (names: CompanyRequestFolderName[]): DriveFolder => {
      const name = names[names.length - 1];
      return folder(name, async () => ({
        entries:
          name === companyRequestFolderTitle && result.virtualFolderWrite?.[corporate] !== undefined
            ? [pending([...names, corporate])]
            : [],
        destination:
          destination && result.virtualFolderWrite?.[name] ? { ...destination, pendingFolders: names } : undefined,
      }));
    };
    for (const name of result.emptyRequestFolders ?? []) entries.push(pending([name]));
    for (const file of result.files) {
      const properties = file.fileProperties;
      entries.push({
        kind: 'file',
        id: file.id,
        title: file.title,
        size: file.fileSize,
        mimeType: file.mimeType,
        modified: file.updatedAt ?? file.createdAt,
        fileProperties: properties && {
          ...properties,
          modified:
            properties.contentModifiedAt === new Date(file.updatedAt ?? 0).getTime() ? properties.modified : undefined,
        },
        change: editable
          ? { id: file.id, canRename: result.permissions.canRename, canDelete: result.permissions.canDelete }
          : undefined,
        replace: destination && result.permissions.canDelete ? file : undefined,
        open: () => this.actions.download.execute({ documentId: file.id, draftToken: null, actor: this.actor }),
      });
    }
    return { entries, destination };
  }
}
