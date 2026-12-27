/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  assertDraftOwner,
  isManagedCompanyFolder,
  assertRecordMatchesScope,
  assertShipmentFolderIsNotProtected,
} from '../domain/documents/DocumentScope';
import { companyRequestFolderTypes, isCompanyRequestFolder } from '../../contracts/processDocuments';
import type { CompanyDocumentTarget, DocumentScope, ScopedRecord } from '../domain/documents/DocumentScope';
import { FolderPatternAccess } from './FolderPatternAccess';
import type { FolderPatternReader } from './ports/FolderPatternReader';
import { allowsFolderOperation } from '../domain/documents/FolderAccess';
import { actorsByRole, allowedActors } from './documentRoleAccess';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { ProcessDocumentAccess, ProcessDocumentOperation } from './ports/ProcessDocumentAccess';
import type {
  DocumentActor,
  DocumentFolderRecord,
  ProcessDocumentRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from './ports/ProcessDocumentsRepository';

import type { SharedEntryChange } from './ports/DocumentShare';

export interface FormRemovalContext {
  collection: 'shipments' | 'transport_runs' | 'our_companies';
  recordId: string;
  transaction: TransactionContext;
  recordChange(change: SharedEntryChange | null): void;
}

export interface ResolveDocumentScopeInput extends CompanyDocumentTarget {
  shipmentId: string | null;
  draftToken: string | null;
  operation: ProcessDocumentOperation;
  actor: DocumentActor;
}

export class DocumentScopeService {
  readonly folderPatterns: FolderPatternAccess;
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly access: ProcessDocumentAccess,
    private readonly patterns?: FolderPatternReader,
  ) {
    this.folderPatterns = new FolderPatternAccess(patterns);
  }

  async assertShipmentFormAccess(
    shipmentId: string | null,
    companyId: string | null,
    folderId: string | null,
    operation: 'read' | 'write',
    actor: DocumentActor,
  ): Promise<void> {
    if (!shipmentId) {
      await this.access.assertDraftAccess?.(operation, actor, companyId);
      return;
    }
    const scope = await this.resolve({ shipmentId, draftToken: null, operation, actor });
    if (folderId) await this.requireFolder(folderId, scope);
    await this.assertFolderAccess(folderId, scope, operation, actor);
  }

  async assertRunFormAccess(
    runId: string | null,
    folderId: string | null,
    operation: 'read' | 'write',
    actor: DocumentActor,
  ): Promise<void> {
    if (!runId) {
      await this.access.assertDraftAccess?.(operation, actor);
      return;
    }
    const scope = await this.resolve({ runId, shipmentId: null, draftToken: null, operation, actor });
    if (folderId) await this.requireFolder(folderId, scope);
    await this.assertFolderAccess(folderId, scope, operation, actor);
  }

  async resolve(input: ResolveDocumentScopeInput, transaction?: TransactionContext): Promise<DocumentScope> {
    if (input.cargoOrderId) {
      if (
        input.companyId ||
        input.companyArea ||
        input.runId ||
        input.shipmentId ||
        input.draftToken ||
        !this.access.assertCargoOrderAccess
      ) {
        throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите один раздел для документов заказа.');
      }
      await this.access.assertCargoOrderAccess(input.cargoOrderId, input.operation, input.actor, transaction);
      return { mode: 'cargo', cargoOrderId: input.cargoOrderId };
    }
    if (input.companyId || input.runId) {
      if (input.shipmentId || input.draftToken) {
        throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите один раздел для документов.');
      }
      if (input.runId && this.access.assertRunAccess) {
        if (transaction)
          await this.access.assertRunAccess(
            input.runId,
            input.operation,
            input.actor,
            input.companyId ?? null,
            transaction,
          );
        else await this.access.assertRunAccess(input.runId, input.operation, input.actor, input.companyId ?? null);
        return { mode: 'run', runId: input.runId };
      }
      if (!input.runId && input.companyId && this.access.assertCompanyAccess) {
        const scope = {
          mode: 'company' as const,
          companyId: input.companyId,
          ...(input.companyArea ? { companyArea: input.companyArea } : {}),
        };
        if (transaction) await this.access.assertCompanyAccess(scope, input.operation, input.actor, transaction);
        else await this.access.assertCompanyAccess(scope, input.operation, input.actor);
        return scope;
      }
      throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Раздел документов недоступен.');
    }
    if (input.shipmentId) {
      if (input.draftToken) {
        throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Укажите поставку или черновик.');
      }
      if (
        !(await (transaction
          ? this.repository.shipmentExists(input.shipmentId, transaction)
          : this.repository.shipmentExists(input.shipmentId)))
      ) {
        throw new ProcessDocumentsError('SHIPMENT_NOT_FOUND', 'Поставка не найдена.');
      }
      if (transaction) await this.access.assertAccess(input.shipmentId, input.operation, input.actor, transaction);
      else await this.access.assertAccess(input.shipmentId, input.operation, input.actor);
      return { mode: 'shipment', shipmentId: input.shipmentId };
    }

    if (!input.draftToken) {
      throw new ProcessDocumentsError(
        'SHIPMENT_REQUIRED',
        'Сначала сохраните поставку или откройте форму создания поставки.',
      );
    }
    await this.access.assertDraftAccess?.(input.operation, input.actor);
    if (
      !input.actor.isRoot &&
      (!input.actor.userId || (await this.repository.draftHasRecordsOwnedByOther(input.draftToken, input.actor.userId)))
    ) {
      throw new ProcessDocumentsError('DRAFT_ACCESS_DENIED', 'Нет прав для действия с черновыми документами поставки.');
    }
    return { mode: 'draft', draftToken: input.draftToken };
  }

  async resolveForDocument(
    document: ProcessDocumentRecord,
    draftToken: string | null,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<DocumentScope> {
    const scope = await this.resolveForExistingRecord(document, draftToken, operation, actor, transaction);
    await this.assertFolderAccess(document.folderId, scope, operation, actor, transaction);
    return scope;
  }

  async assertCompanyFormAccess(
    companyId: string,
    folderId: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    const scope = await this.resolve(
      { companyId, companyArea: 'company', shipmentId: null, draftToken: null, operation: 'write', actor },
      transaction,
    );
    if (transaction) await this.repository.lockDocumentScope(scope, transaction);
    await this.assertCorporatePath(folderId, scope, transaction);
    await this.assertFolderAccess(folderId, scope, 'write', actor, transaction);
  }

  private async assertCorporatePath(folderId: string | null, scope: DocumentScope, transaction?: TransactionContext) {
    const path = await this.getBreadcrumbs(folderId, scope, transaction);
    if (!isCompanyRequestFolder(path[0]?.title ?? '') || path[1]?.title !== companyRequestFolderTypes.our_companies)
      throw new ProcessDocumentsError('CROSS_SCOPE_FOLDER', 'Документ не относится к редактируемой карточке.');
  }

  async assertFormRemoval(form: FormRemovalContext, scope: DocumentScope, parentId: string | null) {
    if (form.collection === 'shipments' && scope.mode === 'shipment' && scope.shipmentId === form.recordId) return;
    if (form.collection === 'transport_runs' && scope.mode === 'run' && scope.runId === form.recordId) return;
    if (
      form.collection === 'our_companies' &&
      scope.mode === 'company' &&
      scope.companyArea === 'company' &&
      scope.companyId === form.recordId
    ) {
      return this.assertCorporatePath(parentId, scope, form.transaction);
    }
    throw new ProcessDocumentsError('CROSS_SCOPE_FOLDER', 'Документ не относится к редактируемой карточке.');
  }

  async resolveForFolder(
    folder: DocumentFolderRecord,
    draftToken: string | null,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<DocumentScope> {
    const scope = await this.resolveForExistingRecord(folder, draftToken, operation, actor, transaction);
    await this.assertFolderAccess(folder.id, scope, operation, actor, transaction);
    if (operation === 'delete' || operation === 'rename') {
      assertShipmentFolderIsNotProtected(folder);
      if (scope.mode === 'company' && scope.companyArea === 'company') {
        const path = await this.getBreadcrumbs(folder.id, scope, transaction);
        if (
          isManagedCompanyFolder(
            scope,
            path.map(({ title }) => title),
          )
        ) {
          throw new ProcessDocumentsError(
            'DOCUMENT_ACCESS_DENIED',
            'Системную папку нельзя удалить или переименовать.',
          );
        }
      }
    }
    return scope;
  }

  async assertFolderAccess(
    folderId: string | null,
    scope: DocumentScope,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<void> {
    if (!folderId || actor.isRoot) return;
    await this.folderActors(folderId, scope, operation, actor, transaction);
  }

  // The caller already checked the owner. For a union we also need to know WHICH
  // role passed that check, so a different role cannot open a restricted child.
  async folderActors(
    folderId: string | null,
    scope: DocumentScope,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
    runCompanyId?: string | null,
    newTitle?: string,
  ): Promise<DocumentActor[]> {
    if (actor.isRoot) return [actor];
    const chain = folderId ? await this.folderChain(folderId, scope, transaction) : [];
    const path = chain.map(({ title }) => title);
    if (newTitle) path.push(newTitle);
    const patterns = await this.folderPatterns.constraints(scope, path, transaction);
    const candidates = actorsByRole(actor);
    return allowedActors(candidates, async (candidate) => {
      if (candidates.length > 1) {
        await this.resolve(
          {
            ...scope,
            shipmentId: scope.mode === 'shipment' ? scope.shipmentId : null,
            draftToken: scope.mode === 'draft' ? scope.draftToken : null,
            ...(scope.mode === 'run' && { companyId: runCompanyId }),
            operation,
            actor: candidate,
          },
          transaction,
        );
      }
      if (
        chain.some(({ grants }) => !allowsFolderOperation(grants, operation, candidate)) ||
        patterns.some(({ grants }) => !allowsFolderOperation(grants, operation, candidate))
      ) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к папке.');
      }
      if (path.length && isCompanyRequestFolder(path[0])) {
        await this.assertCompanyFolderSection(scope, 'requests', operation, candidate, transaction);
        if (path[1] === companyRequestFolderTypes.our_companies) {
          await this.assertCompanyFolderSection(scope, 'corporate', operation, candidate, transaction);
        }
      }
    });
  }

  folderPatternConstraints(scope: DocumentScope, titles: readonly string[], transaction?: TransactionContext) {
    return this.folderPatterns.constraints(scope, titles, transaction);
  }

  async assertNewFolderAccess(
    scope: DocumentScope,
    parentFolderId: string | null,
    title: string,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ) {
    if (actor.isRoot || (!this.patterns && (actor.roles?.length ?? 0) <= 1)) return;
    await this.folderActors(parentFolderId, scope, 'write', actor, transaction, undefined, title);
  }

  async assertFolderPatternRename(
    folder: DocumentFolderRecord,
    scope: DocumentScope,
    title: string,
    actor: DocumentActor,
    transaction: TransactionContext,
  ) {
    if (!this.patterns || actor.isRoot) return;
    const parent = await this.getBreadcrumbs(folder.parentFolderId, scope, transaction);
    const currentPath = [...parent.map((item) => item.title), folder.title];
    await this.folderPatterns.assertRename(
      scope,
      folder.id,
      currentPath,
      title,
      () => this.collectDescendants(folder.id, scope, transaction),
      transaction,
    );
  }

  async allowsCompanyFolderSection(
    scope: DocumentScope,
    section: 'requests' | 'corporate',
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<boolean> {
    if (actor.isRoot || scope.mode !== 'company' || scope.companyArea !== 'company') return true;
    return (
      (await this.access.allowsCompanyFolderSection?.(section, scope.companyId, operation, actor, transaction)) ?? true
    );
  }

  async assertCompanyFolderSection(
    scope: DocumentScope,
    section: 'requests' | 'corporate',
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<void> {
    if (!(await this.allowsCompanyFolderSection(scope, section, operation, actor, transaction))) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к папке.');
    }
  }

  async requireFolder(
    folderId: string | null,
    scope: DocumentScope,
    transaction?: TransactionContext,
    withAuthors = false,
  ): Promise<DocumentFolderRecord | null> {
    if (!folderId) {
      return null;
    }

    const folder = await this.repository.findFolderById(folderId, transaction, withAuthors);
    if (!folder) {
      throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка документов не найдена.');
    }
    assertRecordMatchesScope(folder, scope);
    return folder;
  }

  async requireDocument(documentId: string, transaction?: TransactionContext): Promise<ProcessDocumentRecord> {
    const document = await this.repository.findDocumentById(documentId, transaction);
    if (!document) {
      throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Документ не найден.');
    }
    return document;
  }

  async requireFolderById(folderId: string, transaction?: TransactionContext): Promise<DocumentFolderRecord> {
    const folder = await this.repository.findFolderById(folderId, transaction);
    if (!folder) {
      throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка документов не найдена.');
    }
    return folder;
  }

  async collectDescendants(
    folderId: string,
    scope: DocumentScope,
    transaction?: TransactionContext,
  ): Promise<DocumentFolderRecord[]> {
    const folders: DocumentFolderRecord[] = [];
    const stack = [folderId];
    const visited = new Set(stack);
    while (stack.length) {
      const currentFolderId = stack.pop() as string;
      const children = await this.repository.listChildFolders(scope, currentFolderId, transaction);
      for (const child of children) {
        if (visited.has(child.id)) {
          continue;
        }
        visited.add(child.id);
        folders.push(child);
        stack.push(child.id);
      }
    }
    return folders;
  }

  async getBreadcrumbs(folderId: string | null, scope: DocumentScope, transaction?: TransactionContext) {
    const chain = await this.folderChain(folderId, scope, transaction);
    return chain.map(({ id, title }) => ({ id, title }));
  }

  private async folderChain(
    folderId: string | null,
    scope: DocumentScope,
    transaction?: TransactionContext,
  ): Promise<DocumentFolderRecord[]> {
    const folders: DocumentFolderRecord[] = [];
    const seen = new Set<string>();
    let currentId = folderId;
    while (currentId) {
      if (seen.has(currentId)) {
        throw new ProcessDocumentsError('FOLDER_CYCLE', 'Нельзя создать цикл в структуре папок.');
      }
      seen.add(currentId);
      const folder = await this.requireFolder(currentId, scope, transaction);
      if (!folder) {
        break;
      }
      folders.push(folder);
      currentId = folder.parentFolderId;
    }
    return folders.reverse();
  }

  private async resolveForExistingRecord(
    record: ScopedRecord & { createdById: string | null },
    draftToken: string | null,
    operation: ProcessDocumentOperation,
    actor: DocumentActor,
    transaction?: TransactionContext,
  ): Promise<DocumentScope> {
    if (draftToken && (record.shipmentId || record.runId || record.companyId || record.cargoOrderId)) {
      throw new ProcessDocumentsError('DRAFT_ACCESS_DENIED', 'Запись больше не относится к черновику.');
    }
    if (record.cargoOrderId || record.companyId || record.runId) {
      return this.resolve(
        {
          shipmentId: null,
          draftToken: null,
          ...(record.cargoOrderId && { cargoOrderId: record.cargoOrderId }),
          companyId: record.companyId,
          companyArea: record.companyArea,
          runId: record.runId,
          operation,
          actor,
        },
        transaction,
      );
    }
    if (record.shipmentId) {
      return this.resolve({ shipmentId: record.shipmentId, draftToken: null, operation, actor }, transaction);
    }

    if (!draftToken) {
      throw new ProcessDocumentsError('DRAFT_ACCESS_DENIED', 'Нет прав для действия с черновыми документами поставки.');
    }
    await this.access.assertDraftAccess?.(operation, actor);
    const scope: DocumentScope = { mode: 'draft', draftToken };
    assertDraftOwner(record, scope, actor);
    return scope;
  }
}
