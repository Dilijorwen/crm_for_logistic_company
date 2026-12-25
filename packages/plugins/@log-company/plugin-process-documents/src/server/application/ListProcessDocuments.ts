/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type {
  DocumentActor,
  ProcessDocumentRecord,
  DocumentFolderRecord,
  ProcessDocumentsRepository,
} from './ports/ProcessDocumentsRepository';
import { folderPatternKey } from '../domain/documents/FolderPattern';
import { allowsFolderOperation } from '../domain/documents/FolderAccess';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { ReadFolderSizes } from './ReadFolderSizes';
import { DocumentScopeService } from './DocumentScopeService';
import type { SharedListing, SharedProcessDocuments } from './SharedProcessDocuments';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  isCompanyRequestFolder,
  type CompanyRequestFolderName,
  type DocumentRight,
  type DocumentAccessRule,
} from '../../contracts/processDocuments';

import { isSharedDocumentKey } from './ports/DocumentShare';
import type { CompanyDocumentTarget, DocumentScope } from '../domain/documents/DocumentScope';
import { isShipmentDepartmentFolder, isManagedCompanyFolder } from '../domain/documents/DocumentScope';

function systemFolderAuthors(folder: DocumentFolderRecord) {
  const unchanged =
    folder.createdAt != null &&
    folder.updatedAt != null &&
    new Date(folder.createdAt).getTime() === new Date(folder.updatedAt).getTime();
  return { author: 'Система', ...(unchanged && { updatedByName: 'Система' }) };
}

export interface ListProcessDocumentsInput extends CompanyDocumentTarget {
  shipmentId: string | null;
  draftToken: string | null;
  folderId: string | null;
  actor: DocumentActor;
}

export class ListProcessDocuments {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopeService: DocumentScopeService,
    private readonly shared?: SharedProcessDocuments,
    private readonly sizes?: Pick<ReadFolderSizes, 'listing'>,
  ) {}

  private async readFiles(
    scope: DocumentScope,
    folderId: string | null,
    actor: DocumentActor,
    partial: boolean,
    archive = false,
  ): Promise<SharedListing> {
    if (archive) {
      const docs = await this.repository.listDocuments(scope, folderId);
      if (this.shared?.supports(scope)) {
        try {
          return await this.shared.archive(scope, folderId, docs);
        } catch (error) {
          if (
            !(error instanceof ProcessDocumentsError) ||
            !['DOCUMENT_SHARE_UNAVAILABLE', 'DOCUMENT_SHARE_ACCESS_DENIED'].includes(error.code)
          )
            throw error;
        }
      }
      const unavailableFiles = docs
        .filter((doc) => isSharedDocumentKey(doc.storageKey))
        .map(({ id, title }) => ({ id, title, reason: 'missingFolder' as const }));
      return {
        files: docs.filter((doc) => !isSharedDocumentKey(doc.storageKey)),
        unavailableFiles,
        ...(this.shared?.supports(scope) && { storageIssue: 'offline' as const }),
      };
    }
    if (!this.shared?.supports(scope)) {
      const files = await this.repository.listDocuments(scope, folderId);
      if (partial && files.some((file) => isSharedDocumentKey(file.storageKey))) {
        return { files: files.filter((file) => !isSharedDocumentKey(file.storageKey)), storageIssue: 'disabled' };
      }
      return { files };
    }
    try {
      return await this.shared.refresh(scope, folderId, actor, partial);
    } catch (error) {
      if (!partial || !(error instanceof ProcessDocumentsError)) throw error;
      if (error.code === 'DOCUMENT_SHARE_ACCESS_DENIED') return { files: [], storageIssue: 'denied' };
      if (error.code === 'DOCUMENT_SHARE_UNAVAILABLE') return { files: [], storageIssue: 'offline' };
      throw error;
    }
  }

  async assertCargoParent(shipmentId: string, folderId: string, actor: DocumentActor) {
    const scope = await this.scopeService.resolve({ shipmentId, draftToken: null, actor, operation: 'download' });
    const folder = await this.scopeService.requireFolder(folderId, scope);
    if (folder?.title !== 'Карго' || folder.parentFolderId)
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Изменилась папка «Карго».');
    await this.scopeService.assertFolderAccess(folderId, scope, 'download', actor);
  }

  async execute(input: ListProcessDocumentsInput, partial = false, purpose: 'browse' | 'archive' | 'crm' = 'browse') {
    const scope = await this.scopeService.resolve({ ...input, operation: 'read' });
    let folderId = input.folderId;
    let currentFolder: DocumentFolderRecord | null = null;
    if (folderId) {
      try {
        currentFolder = await this.scopeService.requireFolder(folderId, scope, undefined, purpose === 'crm');
      } catch (error) {
        if (!(error instanceof ProcessDocumentsError) || error.code !== 'FOLDER_NOT_FOUND') throw error;
        folderId = null;
      }
    }

    const candidates = (operation: DocumentRight) =>
      this.scopeService.folderActors(folderId, scope, operation, input.actor, undefined, input.companyId);
    const read = await candidates('read');
    const can = async (operation: 'download' | 'write' | 'delete' | 'rename') => {
      try {
        await this.scopeService.resolve({ ...input, operation });
        return await candidates(operation);
      } catch (error) {
        if (
          error instanceof ProcessDocumentsError &&
          ['SHIPMENT_ACCESS_DENIED', 'DOCUMENT_ACCESS_DENIED', 'DRAFT_ACCESS_DENIED'].includes(error.code)
        )
          return [];
        throw error;
      }
    };
    const [folders, listing, breadcrumbs, write, remove, rename, download] = await Promise.all([
      this.repository.listFolders(scope, folderId),
      this.readFiles(scope, folderId, input.actor, partial, purpose === 'archive'),
      this.scopeService.getBreadcrumbs(folderId, scope),
      purpose !== 'archive' ? can('write') : [],
      purpose !== 'archive' ? can('delete') : [],
      purpose !== 'archive' ? can('rename') : [],
      can('download'),
    ]);
    const actors = { read, write, delete: remove, rename, download };
    const canWrite = write.length > 0 && !listing.storageIssue;
    const canDelete = remove.length > 0 && !listing.storageIssue;
    const canRename = rename.length > 0 && !listing.storageIssue;
    const canDownload = download.length > 0;
    let emptyRequestFolders: CompanyRequestFolderName[] = [];
    const companyFolders = scope.mode === 'company' && scope.companyArea === 'company';
    const isRequestFolder = currentFolder?.parentFolderId === null && isCompanyRequestFolder(currentFolder.title);
    const virtualFolderWrite: Partial<Record<CompanyRequestFolderName, boolean>> = {};
    const sectionRights = new Map<string, Promise<boolean>>();
    const allows = (section: 'requests' | 'corporate', operation: DocumentRight, candidate: DocumentActor) => {
      const key = `${section}:${operation}:${candidate.roles?.[0] ?? ''}`;
      const cached = sectionRights.get(key);
      if (cached) return cached;
      const allowed = this.scopeService.allowsCompanyFolderSection(scope, section, operation, candidate);
      sectionRights.set(key, allowed);
      return allowed;
    };
    const parentPath = breadcrumbs.map(({ title }) => title);
    const childPaths = folders.map(({ title }) => [...parentPath, title]);
    const requestsPath = [companyRequestFolderTitle];
    const corporatePath = [...(isRequestFolder ? parentPath : requestsPath), companyRequestFolderTypes.our_companies];
    if (companyFolders && (!folderId || isRequestFolder)) childPaths.push(requestsPath, corporatePath);
    const patterns = input.actor.isRoot
      ? new Map<string, DocumentAccessRule[]>()
      : await this.scopeService.folderPatterns.read(scope, childPaths);
    const patternAllows = (path: string[], right: DocumentRight, candidate: DocumentActor) => {
      const rules = patterns.get(folderPatternKey(scope, path));
      return !rules || allowsFolderOperation({ rules }, right, candidate);
    };
    const childAllowed = async (
      path: string[],
      right: DocumentRight,
      section?: 'requests' | 'corporate',
      folder?: DocumentFolderRecord,
    ) => {
      for (const candidate of actors[right]) {
        if (!patternAllows(path, right, candidate) || !allowsFolderOperation(folder?.grants, right, candidate))
          continue;
        if (
          section === 'corporate' &&
          !folderId &&
          (!patternAllows(requestsPath, right, candidate) || !(await allows('requests', right, candidate)))
        )
          continue;
        if (!section || (await allows(section, right, candidate))) return true;
      }
      return false;
    };
    if (companyFolders) {
      const corporate = companyRequestFolderTypes.our_companies;
      if (!folderId && !folders.some(({ title }) => isCompanyRequestFolder(title))) {
        if (await childAllowed(requestsPath, 'read', 'requests')) {
          emptyRequestFolders = [companyRequestFolderTitle];
          virtualFolderWrite[companyRequestFolderTitle] =
            canWrite && (await childAllowed(requestsPath, 'write', 'requests'));
          if (await childAllowed(corporatePath, 'read', 'corporate')) {
            virtualFolderWrite[corporate] =
              !!virtualFolderWrite[companyRequestFolderTitle] &&
              (await childAllowed(corporatePath, 'write', 'corporate'));
          }
        }
      } else if (
        isRequestFolder &&
        !folders.some(({ title }) => title === corporate) &&
        (await childAllowed(corporatePath, 'read', 'corporate'))
      ) {
        emptyRequestFolders = [corporate];
        virtualFolderWrite[corporate] = canWrite && (await childAllowed(corporatePath, 'write', 'corporate'));
      }
    }
    const visibleFolders = await Promise.all(
      folders.map(async (folder) => {
        const section = !companyFolders
          ? undefined
          : !folderId && isCompanyRequestFolder(folder.title)
            ? 'requests'
            : isRequestFolder && folder.title === companyRequestFolderTypes.our_companies
              ? 'corporate'
              : undefined;
        const path = [...parentPath, folder.title];
        const allowed = (right: DocumentRight) => childAllowed(path, right, section, folder);
        if (!(await allowed('read'))) return [];
        const blocked = listing.blockedFolderIds?.has(folder.id);
        const protectedFolder = isShipmentDepartmentFolder(folder) || isManagedCompanyFolder(scope, path);
        return [
          {
            ...folder,
            ...(protectedFolder && systemFolderAuthors(folder)),
            canWrite: !blocked && canWrite && (await allowed('write')),
            canRename: !blocked && !protectedFolder && !section && canRename && (await allowed('rename')),
            canDelete: !blocked && !protectedFolder && canDelete && (await allowed('delete')),
          },
        ];
      }),
    );
    const visible = visibleFolders.flat();
    const inCargo = scope.mode === 'shipment' && currentFolder?.title === 'Карго' && !currentFolder.parentFolderId;
    const totals =
      purpose === 'crm' && (visible.length || inCargo)
        ? await this.sizes?.listing(scope, input.actor, input.companyId)
        : undefined;
    const currentManaged =
      currentFolder && (isShipmentDepartmentFolder(currentFolder) || isManagedCompanyFolder(scope, parentPath));
    return {
      ...(inCargo && totals && { orderSizes: Object.fromEntries(totals.orders) }),
      currentFolder: currentFolder && {
        ...currentFolder,
        ...(currentManaged && systemFolderAuthors(currentFolder)),
        canRename: canRename && !currentManaged,
      },
      breadcrumbs,
      folders: visible.map((folder) => ({
        ...folder,
        ...(totals && { file_size: totals.folders.get(folder.id) ?? 0 }),
      })),
      files: listing.files.map((file) =>
        file.createdById === null && isSharedDocumentKey(file.storageKey) ? { ...file, author: 'Система' } : file,
      ),
      ...(purpose === 'archive' && {
        archive: scope,
        openShared: async (file: ProcessDocumentRecord, actor: DocumentActor) => {
          const fresh = await this.scopeService.resolve({ ...input, actor, operation: 'download' });
          await this.scopeService.assertFolderAccess(folderId, fresh, 'download', actor);
          if (!this.shared) throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Сетевая папка недоступна.');
          return this.shared.openArchive(fresh, file);
        },
      }),
      ...(listing.storageIssue && { storageIssue: listing.storageIssue }),
      ...(listing.unavailableFiles?.length && { unavailableFiles: listing.unavailableFiles }),
      ...(emptyRequestFolders.length && { emptyRequestFolders }),
      ...(companyFolders && { virtualFolderWrite }),
      permissions: {
        canRead: true,
        canDownload,
        canWrite,
        canDelete,
        canRename,
        canManageAccess: input.actor.isRoot && scope.mode !== 'draft',
      },
    };
  }
}
