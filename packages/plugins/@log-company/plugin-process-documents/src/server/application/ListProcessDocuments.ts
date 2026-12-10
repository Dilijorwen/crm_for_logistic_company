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
  DocumentFolderRecord,
  ProcessDocumentsRepository,
} from './ports/ProcessDocumentsRepository';
import { folderPatternKey } from '../domain/documents/FolderPattern';
import { allowsFolderOperation } from '../domain/documents/FolderAccess';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { DocumentScopeService } from './DocumentScopeService';
import type { SharedProcessDocuments } from './SharedProcessDocuments';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  isCompanyRequestFolder,
  type CompanyRequestFolderName,
  type DocumentRight,
  type DocumentAccessRule,
} from '../../contracts/processDocuments';

import type { CompanyDocumentTarget } from '../domain/documents/DocumentScope';
import { isShipmentDepartmentFolder, isManagedCompanyFolder } from '../domain/documents/DocumentScope';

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
  ) {}

  async execute(input: ListProcessDocumentsInput) {
    const scope = await this.scopeService.resolve({ ...input, operation: 'read' });
    let folderId = input.folderId;
    let currentFolder: DocumentFolderRecord | null = null;
    if (folderId) {
      try {
        currentFolder = await this.scopeService.requireFolder(folderId, scope);
      } catch (error) {
        if (!(error instanceof ProcessDocumentsError) || error.code !== 'FOLDER_NOT_FOUND') throw error;
        folderId = null;
      }
    }

    await this.scopeService.assertFolderAccess(folderId, scope, 'read', input.actor);
    const can = async (operation: 'write' | 'delete' | 'rename') => {
      try {
        await this.scopeService.resolve({ ...input, operation });
        await this.scopeService.assertFolderAccess(folderId, scope, operation, input.actor);
        return true;
      } catch (error) {
        if (
          error instanceof ProcessDocumentsError &&
          ['SHIPMENT_ACCESS_DENIED', 'DOCUMENT_ACCESS_DENIED', 'DRAFT_ACCESS_DENIED'].includes(error.code)
        )
          return false;
        throw error;
      }
    };
    const [folders, files, breadcrumbs, canWrite, canDelete, canRename] = await Promise.all([
      this.repository.listFolders(scope, folderId),
      this.shared?.supports(scope)
        ? this.shared.refresh(scope, folderId, input.actor)
        : this.repository.listDocuments(scope, folderId),
      this.scopeService.getBreadcrumbs(folderId, scope),
      can('write'),
      can('delete'),
      can('rename'),
    ]);
    let emptyRequestFolders: CompanyRequestFolderName[] = [];
    const companyFolders = scope.mode === 'company' && scope.companyArea === 'company';
    const isRequestFolder = currentFolder?.parentFolderId === null && isCompanyRequestFolder(currentFolder.title);
    const virtualFolderWrite: Partial<Record<CompanyRequestFolderName, boolean>> = {};
    const sectionRights = new Map<string, Promise<boolean>>();
    const allows = (section: 'requests' | 'corporate', operation: DocumentRight) => {
      const key = `${section}:${operation}`;
      const cached = sectionRights.get(key);
      if (cached) return cached;
      const allowed = this.scopeService.allowsCompanyFolderSection(scope, section, operation, input.actor);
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
    const patternAllows = (path: string[], right: DocumentRight) => {
      const rules = patterns.get(folderPatternKey(scope, path));
      return !rules || allowsFolderOperation({ rules }, right, input.actor);
    };
    if (companyFolders) {
      const corporate = companyRequestFolderTypes.our_companies;
      if (!folderId && !folders.some(({ title }) => isCompanyRequestFolder(title))) {
        if (patternAllows(requestsPath, 'read') && (await allows('requests', 'read'))) {
          emptyRequestFolders = [companyRequestFolderTitle];
          virtualFolderWrite[companyRequestFolderTitle] =
            canWrite && patternAllows(requestsPath, 'write') && (await allows('requests', 'write'));
          if (patternAllows(corporatePath, 'read') && (await allows('corporate', 'read'))) {
            virtualFolderWrite[corporate] =
              !!virtualFolderWrite[companyRequestFolderTitle] &&
              patternAllows(corporatePath, 'write') &&
              (await allows('corporate', 'write'));
          }
        }
      } else if (
        isRequestFolder &&
        !folders.some(({ title }) => title === corporate) &&
        patternAllows(corporatePath, 'read') &&
        (await allows('corporate', 'read'))
      ) {
        emptyRequestFolders = [corporate];
        virtualFolderWrite[corporate] =
          canWrite && patternAllows(corporatePath, 'write') && (await allows('corporate', 'write'));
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
        const allowed = (right: DocumentRight) =>
          patternAllows(path, right) &&
          allowsFolderOperation(folder.grants, right, input.actor) &&
          (!section || allows(section, right));
        if (!(await allowed('read'))) return [];
        const protectedFolder = isShipmentDepartmentFolder(folder) || isManagedCompanyFolder(scope, path);
        return [
          {
            ...folder,
            canWrite: canWrite && (await allowed('write')),
            canRename: !protectedFolder && !section && canRename && (await allowed('rename')),
            canDelete: !protectedFolder && canDelete && (await allowed('delete')),
          },
        ];
      }),
    );
    return {
      currentFolder: currentFolder && {
        ...currentFolder,
        canRename:
          canRename && !isShipmentDepartmentFolder(currentFolder) && !isManagedCompanyFolder(scope, parentPath),
      },
      breadcrumbs,
      folders: visibleFolders.flat(),
      files,
      ...(emptyRequestFolders.length && { emptyRequestFolders }),
      ...(companyFolders && { virtualFolderWrite }),
      permissions: {
        canRead: true,
        canWrite,
        canDelete,
        canRename,
        canManageAccess: input.actor.isRoot && scope.mode !== 'draft',
      },
    };
  }
}
