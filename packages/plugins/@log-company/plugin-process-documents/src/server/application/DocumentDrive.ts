/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  hasCompanyFiles,
  catalogNodeKey,
  catalogNodeTitle,
  type CatalogFolder,
  type CatalogItem,
  type CatalogNode,
} from '../../contracts/documentCatalog';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  type CompanyRequestFolderName,
  type SectionPermissions,
} from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { contractStatusSection, documentRecordId } from '../../contracts/processDocuments';
import { allowedActors, actorsByRole } from './documentRoleAccess';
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

interface ListOptions {
  childKey?: string;
}

export interface DriveFolder extends Entry {
  kind: 'folder';
  key: string;
  list(options?: ListOptions): Promise<DriveListing>;
}

export interface DriveFile extends Entry {
  kind: 'file';
  unavailable?: boolean;
  id: string;
  canDownload: boolean;
  attachmentOwnerId?: string;
  size?: number;
  mimeType?: string;
  fileProperties?: DocumentFileProperties;
  replace?: ProcessDocumentRecord;
  open(): Promise<{ content: unknown; size?: number; modified?: string }>;
}

export type DriveEntry = DriveFolder | DriveFile;

export interface DriveListing {
  entries: DriveEntry[];
  destination?: DriveDestination;
  folderDownload?: boolean;
  storageIssue?: boolean;
}

export type RecordListing = (id: string, actor: DocumentActor) => Promise<DriveListing>;
interface CatalogActions {
  companyFileCatalog: Pick<ReadCompanyFileCatalog, 'list' | 'processFolders' | 'open'>;
  permitCatalog: Pick<ReadPermitCatalog, 'folders' | 'files' | 'open'>;
  list: Pick<ListProcessDocuments, 'execute'> & Partial<Pick<ListProcessDocuments, 'assertCargoParent'>>;
  permitRecord?: RecordListing;
  download: Pick<DownloadProcessDocument, 'execute'>;
}

function folder(node: CatalogNode | { title: string; key: string }, list: DriveFolder['list']): DriveFolder {
  const { title, key } = 'type' in node ? { title: catalogNodeTitle(node), key: catalogNodeKey(node) } : node;
  return { kind: 'folder', title, key, list };
}

// A drive is scoped to one request. Every step resolves against the current user's catalogue.
export class DocumentDrive {
  constructor(
    private readonly actions: CatalogActions,
    private readonly sectionPermissions: (
      companyId: string | null,
      actor: DocumentActor,
    ) => Promise<SectionPermissions>,
    private readonly actor: DocumentActor,
    private readonly cargoOrders?: (shipmentId: string, actor: DocumentActor) => Promise<CatalogItem[]>,
  ) {}

  root(): DriveFolder {
    return folder({ title: 'CRM', key: 'root' }, async () => {
      const companies = await this.all({ kind: 'companies' });
      const entries: DriveFolder[] = [];
      if (companies.some(hasCompanyFiles)) entries.push(this.companies(companies));
      if (
        companies.some((company) => company.visibleSections?.includes('ved')) ||
        (await this.sectionPermissions(null, this.actor)).sections.ved
      )
        entries.push(this.ved());
      return { entries };
    });
  }

  companies(companies?: CatalogItem[]): DriveFolder {
    return folder({ type: 'catalog' }, async (options) => ({
      entries: (companies ?? (await this.all({ kind: 'companies' }, options)))
        .filter(hasCompanyFiles)
        .map((company) => folder({ type: 'company', company }, ({ childKey } = {}) => this.company(company, childKey))),
    }));
  }

  ved(): DriveFolder {
    return folder({ type: 'ved' }, async () => ({
      entries: (await this.actions.companyFileCatalog.processFolders(this.actor)).map((group) =>
        this.processGroup(group),
      ),
    }));
  }

  private processGroup(group: CatalogFolder): DriveFolder {
    const card = (shipment: CatalogItem) =>
      folder({ type: 'shipment', shipment }, () => this.scoped({ shipmentId: String(shipment.id) }, null));
    return folder({ type: 'processGroup', folder: group }, async () => ({
      entries: [
        ...(group.children ?? []).map((child) => this.processGroup(child)),
        ...(group.items ?? []).map((run) =>
          folder({ type: 'run', run }, ({ childKey } = {}) =>
            this.scoped({ runId: String(run.id), shipmentId: null }, null, (run.cards ?? []).map(card), childKey),
          ),
        ),
        ...(group.cards ?? []).map(card),
      ],
    }));
  }

  direct(key: string): DriveFolder {
    const [kind, id, second, ...rest] = key.split(':');
    if (documentRecordId(id) && !rest.length && (second === undefined || documentRecordId(second))) {
      const owner = (title: string, scope: Scope) => folder({ key, title }, () => this.scoped(scope, null));
      if (kind === 'run')
        return folder({ key, title: 'Рейс №' + id }, async (options) => {
          const shipments = await this.shipments(second, id, options);
          return this.scoped({ runId: id, companyId: second, shipmentId: null }, null, shipments.entries);
        });
      if (kind === 'agreements' && second)
        return owner('Доп. соглашение', { companyId: id, companyArea: `contract:${second}`, shipmentId: null });
      if (second === undefined) {
        if (kind === 'corporate') return owner('Учредительные документы', { companyId: id, shipmentId: null });
        if (kind === 'shipment') return owner('Поставка №' + id, { shipmentId: id });
        if (kind === 'cargoOrder') return owner('КГ-' + id, { cargoOrderId: id, shipmentId: null });
        const list = this.actions.permitRecord;
        if (kind === 'permit' && list)
          return folder({ key, title: 'Разрешительный документ №' + id }, () => list(id, this.actor));
      }
    }
    throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите папку документов.');
  }

  private async all(query: CatalogListQuery, { childKey }: ListOptions = {}) {
    const items: CatalogItem[] = [];
    const key = query.kind === 'companies' ? 'company:' : query.kind === 'contracts' ? 'contract:' : 'shipment:';
    if (childKey && !childKey.startsWith(key)) return [];
    for (let page = 1; ; page++) {
      const { rows, total } = await this.actions.companyFileCatalog.list(query, page, this.actor);
      if (childKey) {
        const match = rows.find((row) => key + row.id === childKey);
        if (match) return [match];
      }
      items.push(...rows);
      if (!rows.length || items.length >= total) return childKey ? [] : items;
    }
  }

  private async company(company: CatalogItem, childKey?: string): Promise<DriveListing> {
    const companyId = String(company.id);
    const { sections } = await this.sectionPermissions(companyId, this.actor);
    const entries: DriveEntry[] = [];
    if (sections.permits) {
      entries.push(
        folder({ type: 'permits', company }, async (options) => {
          const groups = await this.actions.permitCatalog.folders(companyId, this.actor);
          return this.scoped(
            { companyId, companyArea: 'permits', shipmentId: null },
            null,
            this.groups(company, 'permitGroup', groups),
            options?.childKey,
          );
        }),
      );
    }
    if (sections.contracts) {
      entries.push(
        folder({ type: 'contracts', company }, async () => ({
          entries: [true, false]
            .filter((active) => sections[contractStatusSection(active)] !== false)
            .map((active) =>
              folder({ type: 'contractStatus', company, active }, async (options) => ({
                entries: (await this.all({ kind: 'contracts', companyId, active }, options)).map((contract) =>
                  folder({ type: 'contract', company, contract }, (options) =>
                    this.contract(company, contract, options),
                  ),
                ),
              })),
            ),
        })),
      );
    }
    if (!sections.company) return { entries };
    return this.scoped({ companyId, companyArea: 'company', shipmentId: null }, null, entries, childKey);
  }

  private async contract(company: CatalogItem, contract: CatalogItem, options?: ListOptions): Promise<DriveListing> {
    const companyId = String(company.id);
    const contractId = String(contract.id);
    const agreements = folder({ type: 'agreements', company, contract }, () =>
      this.scoped({ companyId, companyArea: `contract:${contractId}`, shipmentId: null }, null),
    );
    if (options?.childKey) return { entries: [agreements] };
    const files = await this.all({ kind: 'contractAttachments', companyId, contractId }, options);
    return {
      entries: [
        agreements,
        ...files.map((item) =>
          this.attachment(item, contractId, () =>
            this.actions.companyFileCatalog.open(companyId, contractId, String(item.id), this.actor),
          ),
        ),
      ],
    };
  }

  private attachment(item: CatalogItem, ownerId: string, open: DriveFile['open']): DriveFile {
    return {
      kind: 'file',
      id: 'attachment:' + item.id,
      attachmentOwnerId: ownerId,
      canDownload: item.canDownload === true,
      title: item.title,
      modified: item.updatedAt ?? item.createdAt,
      size: item.file_size,
      open,
    };
  }

  private groups(company: CatalogItem, type: 'permitGroup', groups: CatalogFolder[]): DriveFolder[] {
    const companyId = String(company.id);
    return groups.map((group) =>
      folder({ type, company, folder: group }, async (options) => {
        const entries: DriveEntry[] = this.groups(company, type, group.children ?? []);
        const owners = options?.childKey ? [] : group.attachments ?? [];
        for (const owner of owners) {
          const permitId = String(owner);
          const files = await this.actions.permitCatalog.files(companyId, permitId, this.actor);
          for (const item of files) {
            entries.push(
              this.attachment(item, permitId, () =>
                this.actions.permitCatalog.open(companyId, permitId, String(item.id), this.actor),
              ),
            );
          }
        }
        return { entries };
      }),
    );
  }

  private async shipments(companyId: string | undefined, runId?: string, options?: ListOptions): Promise<DriveListing> {
    if (companyId === undefined && runId === undefined)
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите компанию или рейс.');
    const shipments = await this.all(
      companyId !== undefined ? { kind: 'shipments', companyId, runId } : { kind: 'shipments', runId: String(runId) },
      options,
    );
    return {
      entries: shipments.map((shipment) =>
        folder({ type: 'shipment', shipment }, () => this.scoped({ shipmentId: String(shipment.id) }, null)),
      ),
    };
  }

  private async scoped(
    scope: Scope,
    folderId: string | null,
    entries: DriveEntry[] = [],
    childKey?: string,
    cargoParent?: { shipmentId: string; folderId: string },
  ): Promise<DriveListing> {
    if (childKey && entries.some((entry) => entry.kind === 'folder' && entry.key === childKey)) return { entries };
    const input = { ...scope, actor: this.actor, draftToken: null, folderId };
    const result = entries.length
      ? await this.actions.list.execute(input, true)
      : await this.actions.list.execute(input);
    // The browser can fall back to the root when a folder disappears. A filesystem path cannot.
    if (folderId && result.currentFolder?.id !== folderId) {
      throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка не найдена.');
    }
    if (
      this.cargoOrders &&
      scope.shipmentId &&
      result.currentFolder?.title === 'Карго' &&
      !result.currentFolder.parentFolderId
    ) {
      const parent = { shipmentId: scope.shipmentId, folderId: result.currentFolder.id };
      for (const order of await this.cargoOrders(scope.shipmentId, this.actor)) {
        entries.push(
          folder({ key: 'order:' + order.id, title: order.title }, () =>
            this.scoped({ shipmentId: null, cargoOrderId: String(order.id) }, null, [], undefined, parent),
          ),
        );
      }
    }
    const editable = scope.companyArea === 'company' || scope.companyArea?.startsWith('contract:');
    const destination =
      editable && result.permissions.canWrite ? { ...scope, folderId, pendingFolders: [] } : undefined;
    for (const child of result.folders) {
      entries.push({
        ...folder({ title: child.title, key: 'folder:' + child.id }, () =>
          this.scoped(scope, child.id, [], undefined, cargoParent),
        ),
        modified: child.updatedAt ?? child.createdAt,
        change: editable ? { id: child.id, canRename: child.canRename, canDelete: child.canDelete } : undefined,
      });
    }
    const corporate = companyRequestFolderTypes.our_companies;
    const pending = (names: CompanyRequestFolderName[]): DriveFolder => {
      const name = names[names.length - 1];
      return folder(
        { title: name, key: name === companyRequestFolderTitle ? 'virtual:requests' : 'virtual:corporate' },
        async () => ({
          entries:
            name === companyRequestFolderTitle && result.virtualFolderWrite?.[corporate] !== undefined
              ? [pending([...names, corporate])]
              : [],
          destination:
            destination && result.virtualFolderWrite?.[name] ? { ...destination, pendingFolders: names } : undefined,
        }),
      );
    };
    for (const name of result.emptyRequestFolders ?? []) entries.push(pending([name]));
    for (const missing of (result.archive ? result.unavailableFiles : undefined) ?? []) {
      entries.push({
        kind: 'file',
        title: missing.title,
        id: missing.id,
        canDownload: false,
        unavailable: true,
        open: async () => {
          throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Документ недоступен.');
        },
      });
    }
    for (const file of result.files) {
      const properties = file.fileProperties;
      entries.push({
        kind: 'file',
        id: file.id,
        canDownload: result.permissions.canDownload === true,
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
        open: async () => {
          let actor = this.actor;
          if (cargoParent) {
            const allowed = await allowedActors(actorsByRole(actor), async (candidate) => {
              if (this.actions.list.assertCargoParent)
                await this.actions.list.assertCargoParent(cargoParent.shipmentId, cargoParent.folderId, candidate);
              else {
                const parent = await this.actions.list.execute({ ...cargoParent, actor: candidate, draftToken: null });
                if (!parent.permissions.canDownload || parent.currentFolder?.title !== 'Карго')
                  throw new ProcessDocumentsError(
                    'DOCUMENT_ACCESS_DENIED',
                    'Нет права на скачивание из папки «Карго».',
                  );
              }
              const orders = await this.cargoOrders?.(cargoParent.shipmentId, candidate);
              if (!orders?.some((order) => String(order.id) === scope.cargoOrderId))
                throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Изменилась связь с заказом.');
            });
            if (allowed.length !== 1 || allowed[0] !== actor)
              actor = { ...actor, roles: allowed.flatMap((row) => row.roles ?? []) };
          }
          if (result.openShared && file.storageKey.startsWith('smb:')) return result.openShared(file, actor);
          return this.actions.download.execute({
            documentId: file.id,
            draftToken: null,
            actor,
            ...(result.archive && {
              archive: {
                scope: result.archive,
                folderId,
                title: file.title,
                modified: file.updatedAt ?? file.createdAt,
                size: file.fileSize,
                storageKey: file.storageKey,
              },
            }),
          });
        },
      });
    }
    return {
      entries,
      destination,
      folderDownload: folderId ? result.permissions.canDownload === true : undefined,
      storageIssue: !!result.storageIssue,
    };
  }
}
