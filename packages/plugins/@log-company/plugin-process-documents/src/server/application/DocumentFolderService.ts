/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createUniqueDocumentName } from '../domain/documents/DocumentName';
import {
  companyRequestFolderTypes,
  isCompanyRequestFolder,
  shipmentDepartmentFolders,
} from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import type { RegisterFolderRollback } from './ports/DocumentShare';
import type { IdentifierGenerator } from './ports/DocumentStorage';
import type {
  DocumentActor,
  DocumentFolderRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from './ports/ProcessDocumentsRepository';
import { DocumentScopeService } from './DocumentScopeService';
import type { SharedProcessDocuments } from './SharedProcessDocuments';

export class DocumentFolderService {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopeService: DocumentScopeService,
    private readonly identifierGenerator: IdentifierGenerator,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  async ensureShipmentDepartmentFolders(shipmentId: string, actorId: string | null, transaction?: TransactionContext) {
    const scope = { mode: 'shipment', shipmentId } as const;
    const ensure = async (tx: TransactionContext) => {
      await this.repository.lockDocumentScope(scope, tx);
      const existing = new Set(await this.repository.listFolderTitles(scope, null, tx));
      for (const title of shipmentDepartmentFolders) {
        if (existing.has(title)) continue;
        await this.repository.createFolder(
          { id: this.identifierGenerator.generate(), title, scope, parentFolderId: null, actorId },
          tx,
        );
      }
    };
    if (transaction) await ensure(transaction);
    else await this.repository.withTransaction(ensure);
  }

  async create(
    scope: DocumentScope,
    title: string,
    parentFolderId: string | null,
    actor: DocumentActor,
    transaction?: TransactionContext,
    onRollback?: RegisterFolderRollback,
  ): Promise<DocumentFolderRecord> {
    const parent = await this.scopeService.requireFolder(parentFolderId, scope, transaction);
    if (transaction && scope.mode === 'company' && scope.companyArea === 'company') {
      const requestRoot = !parent && isCompanyRequestFolder(title);
      const corporateFolder =
        parent?.parentFolderId === null &&
        isCompanyRequestFolder(parent.title) &&
        title === companyRequestFolderTypes.our_companies;
      if (requestRoot || corporateFolder) {
        await this.scopeService.assertCompanyFolderSection(scope, 'requests', 'write', actor);
        if (corporateFolder) await this.scopeService.assertCompanyFolderSection(scope, 'corporate', 'write', actor);
        const matches = (await this.repository.listFolders(scope, parentFolderId, transaction)).filter((folder) =>
          requestRoot ? isCompanyRequestFolder(folder.title) : folder.title === title,
        );
        if (matches.length > 1) {
          throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'Найдено несколько папок с таким именем.');
        }
        if (matches[0]) {
          await this.scopeService.assertFolderAccess(matches[0].id, scope, 'write', actor, transaction);
          return matches[0];
        }
      }
    }
    const existingTitles = await this.repository.listFolderTitles(scope, parentFolderId, transaction);
    const uniqueTitle = createUniqueDocumentName(title, existingTitles, false);
    await this.scopeService.assertNewFolderAccess(scope, parentFolderId, uniqueTitle, actor, transaction);
    const folder = await this.repository.createFolder(
      {
        id: this.identifierGenerator.generate(),
        title: uniqueTitle,
        scope,
        parentFolderId,
        actorId: actor.userId,
      },
      transaction,
    );
    await this.shared?.ensureFolder(scope, folder.id, transaction, onRollback);
    return folder;
  }

  async createPath(
    scope: DocumentScope,
    parentFolderId: string | null,
    folderNames: string[],
    actor: DocumentActor,
    cache: Map<string, string>,
    transaction?: TransactionContext,
    onRollback?: RegisterFolderRollback,
  ): Promise<{ folderId: string | null; created: DocumentFolderRecord[] }> {
    let currentParentId = parentFolderId;
    const created: DocumentFolderRecord[] = [];
    for (const folderName of folderNames) {
      const cacheKey = `${currentParentId || 'root'}\n${folderName}`;
      const cachedFolderId = cache.get(cacheKey);
      if (cachedFolderId) {
        currentParentId = cachedFolderId;
        continue;
      }

      if (
        currentParentId === null &&
        scope.mode === 'shipment' &&
        actor.creatingOwner?.resource === 'shipments' &&
        actor.creatingOwner.recordId === scope.shipmentId &&
        shipmentDepartmentFolders.some((title) => title === folderName)
      ) {
        const matches = (await this.repository.listFolders(scope, null, transaction)).filter(
          (folder) => folder.title === folderName,
        );
        if (matches.length > 1) {
          throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'Найдено несколько папок с таким именем.');
        }
        if (matches[0]) {
          await this.scopeService.assertFolderAccess(matches[0].id, scope, 'write', actor, transaction);
          currentParentId = matches[0].id;
          cache.set(cacheKey, currentParentId);
          continue;
        }
      }

      const folder = await this.create(scope, folderName, currentParentId, actor, transaction, onRollback);
      created.push(folder);
      currentParentId = folder.id;
      cache.set(cacheKey, currentParentId);
    }
    return { folderId: currentParentId, created };
  }
}
