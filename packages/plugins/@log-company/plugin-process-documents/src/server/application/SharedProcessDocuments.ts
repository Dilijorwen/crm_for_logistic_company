/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { isDocumentNameSegment } from '../domain/documents/DocumentName';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { FolderIssue, UnavailableFile } from '../../contracts/documentIntegrity';
import type { DocumentChange, DocumentJournal } from './ports/DocumentJournal';
import { documentScopeLockKey, type DocumentScope } from '../domain/documents/DocumentScope';
import type { DocumentScopeService } from './DocumentScopeService';
import {
  isSharedDocumentKey,
  sharedDocumentKey,
  type DocumentShare,
  type RegisterFolderRollback,
  type SharedEntryChange,
  type SharedFileRollback,
  type SharedFileVersion,
} from './ports/DocumentShare';
import type { ApplicationLogger, DocumentStorage, IdentifierGenerator } from './ports/DocumentStorage';
import type {
  DocumentActor,
  ProcessDocumentRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from './ports/ProcessDocumentsRepository';

export interface SharedListing {
  files: ProcessDocumentRecord[];
  unavailableFiles?: UnavailableFile[];
  storageIssue?: FolderIssue;
  blockedFolderIds?: ReadonlySet<string>;
}

export class SharedProcessDocuments {
  constructor(
    private readonly share: DocumentShare,
    private readonly repository: ProcessDocumentsRepository,
    private readonly scopes: DocumentScopeService,
    private readonly identifiers: IdentifierGenerator,
    private readonly importDocument: (
      path: readonly string[],
      document: ProcessDocumentRecord,
    ) => Promise<SharedFileRollback>,
    private readonly logger: ApplicationLogger,
    private readonly storage: Pick<DocumentStorage, 'enqueueDeletion'>,
    private readonly journal?: DocumentJournal,
  ) {}

  async record(scope: DocumentScope, actor: DocumentActor, changes: readonly DocumentChange[], tx: TransactionContext) {
    if (!this.journal || !changes.length || !this.supports(scope)) return;
    if (!actor.userId) throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Войдите в систему.');
    await this.journal.record(documentScopeLockKey(scope), actor.userId, changes, tx);
  }

  supports(scope: DocumentScope): boolean {
    return scope.mode !== 'draft';
  }

  async ensureFolder(
    scope: DocumentScope,
    folderId: string,
    transaction?: TransactionContext,
    onRollback?: RegisterFolderRollback,
  ) {
    if (!this.supports(scope)) return;
    const path = await this.path(scope, folderId, transaction);
    if (!(await this.share.ensureFolder(path, this.canCreate(scope, folderId, transaction), onRollback))) {
      throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Папка с сетевыми документами недоступна.');
    }
  }

  private canCreate(scope: DocumentScope, folderId: string | null, tx?: TransactionContext) {
    return async (firstMissingSegment: number) => {
      // Creating even an empty parent can hide an entire tree moved in Explorer.
      const index = firstMissingSegment - this.ownerPath(scope).length;
      const missing = index < 0 ? null : (await this.scopes.getBreadcrumbs(folderId, scope, tx))[index].id;
      return !(await this.repository.hasSharedDocuments(scope, missing, tx));
    };
  }

  async store(scope: DocumentScope, folderId: string | null, title: string, source: string, tx: TransactionContext) {
    const folders = await this.path(scope, folderId, tx);
    return this.share.store([...folders, title], source, this.canCreate(scope, folderId, tx));
  }

  async open(scope: DocumentScope, document: ProcessDocumentRecord) {
    const folders = await this.path(scope, document.folderId);
    return this.share.open([...folders, document.title]);
  }

  // Browsing an archive must not synchronise MinIO, create remote directories,
  // register a new file, or update the document journal.
  async archive(
    scope: DocumentScope,
    folderId: string | null,
    documents: ProcessDocumentRecord[],
  ): Promise<SharedListing> {
    const directory = await this.path(scope, folderId);
    const listing = await this.share.list(directory);
    const stored = new Map(documents.map((doc) => [doc.title.toLowerCase(), doc]));
    const files = documents.filter((doc) => !isSharedDocumentKey(doc.storageKey));
    const found = new Set<string>();
    for (const entry of listing.files) {
      const key = entry.title.toLowerCase();
      if (found.has(key))
        throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'В сетевой папке есть одинаковые имена файлов.');
      found.add(key);
      const existing = stored.get(key);
      if (existing && !isSharedDocumentKey(existing.storageKey)) continue;
      const id = existing?.id ?? 'share:' + entry.title;
      files.push({
        id,
        folderId,
        createdById: null,
        shipmentId: null,
        draftToken: null,
        originalFilename: entry.title,
        ...existing,
        title: entry.title,
        storageKey: sharedDocumentKey(id),
        fileSize: entry.size,
        mimeType: entry.mimeType,
        updatedAt: entry.updatedAt,
      });
    }
    const unavailableFiles = documents
      .filter((doc) => isSharedDocumentKey(doc.storageKey) && !found.has(doc.title.toLowerCase()))
      .map(({ id, title }) => ({ id, title, reason: 'missingFile' as const }));
    return { files, unavailableFiles };
  }

  async fileVersion(scope: DocumentScope, file: ProcessDocumentRecord, tx?: TransactionContext) {
    const folders = await this.path(scope, file.folderId, tx);
    return this.share.fileVersion([...folders, file.title]);
  }

  async openArchive(scope: DocumentScope, file: ProcessDocumentRecord, version?: SharedFileVersion) {
    const folders = await this.path(scope, file.folderId);
    return this.share.open(
      [...folders, file.title],
      version ?? { size: file.fileSize, modified: new Date(file.updatedAt ?? 0).getTime() },
    );
  }

  async edit(
    work: (transaction: TransactionContext, record: (change: SharedEntryChange | null) => void) => Promise<void>,
  ): Promise<void> {
    let change: SharedEntryChange | null = null;
    await this.repository.withTransaction(
      (transaction) => work(transaction, (entry) => (change = entry)),
      () => this.finishChange(change, 'rollback'),
    );
    await this.finishChange(change, 'commit');
  }

  async rename(
    scope: DocumentScope,
    parentId: string | null,
    title: string,
    nextTitle: string,
    kind: 'file' | 'folder',
    transaction: TransactionContext,
  ) {
    const parent = await this.path(scope, parentId, transaction);
    return this.share.rename([...parent, title], nextTitle, kind);
  }

  async removeFile(
    scope: DocumentScope,
    document: ProcessDocumentRecord,
    transaction: TransactionContext,
    checkVersion = false,
  ) {
    const parent = await this.path(scope, document.folderId, transaction);
    const path = [...parent, document.title];
    if (!checkVersion) return this.share.remove(path, 'file');
    return this.share.remove(path, 'file', undefined, {
      size: document.fileSize,
      modified: new Date(document.updatedAt ?? 0).getTime(),
      identity: document.sharedIdentity,
    });
  }

  async prepareOwnerRemoval(
    scope: Extract<DocumentScope, { mode: 'shipment' | 'run' }>,
    documents: readonly ProcessDocumentRecord[],
    transaction: TransactionContext,
  ) {
    const root = this.ownerPath(scope);
    const folders = await this.repository.listFoldersByOwner(scope, transaction);
    const children = new Map<string | null, typeof folders>();
    for (const folder of folders) {
      const siblings = children.get(folder.parentFolderId) ?? [];
      siblings.push(folder);
      children.set(folder.parentFolderId, siblings);
    }
    const paths = new Map<string | null, string>([[null, '']]);
    const conflict = () =>
      new ProcessDocumentsError('OWNER_HAS_SHARED_DOCUMENTS', 'Проверьте содержимое сетевой папки.');
    const known = new Set<string>();
    // Walk down from the root. Cycles and foreign parents leave unreachable folders.
    for (const [parent, prefix] of paths) {
      for (const folder of children.get(parent) ?? []) {
        const path = prefix + folder.title + '/';
        if (!isDocumentNameSegment(folder.title) || known.has(path) || paths.has(folder.id)) throw conflict();
        known.add(path);
        paths.set(folder.id, path);
      }
    }
    if (paths.size !== folders.length + 1) throw conflict();
    const files = documents.filter((document) => isSharedDocumentKey(document.storageKey));
    for (const file of files) {
      const parent = paths.get(file.folderId);
      if (parent === undefined || !isDocumentNameSegment(file.title)) throw conflict();
      if (known.has(parent + file.title)) throw conflict();
      known.add(parent + file.title);
    }
    return async () => {
      const change = await this.share.remove(root, 'folder', known);
      if (!change && files.length) throw conflict();
      return change;
    };
  }

  async folderVersion(scope: DocumentScope, folderId: string) {
    return this.share.folderVersion(await this.path(scope, folderId));
  }

  async removeFolder(
    scope: DocumentScope,
    folderId: string,
    folderIds: readonly string[],
    documents: readonly ProcessDocumentRecord[],
    transaction: TransactionContext,
    verifyFolder?: (version: string | null) => void,
  ) {
    const root = await this.path(scope, folderId, transaction);
    const paths = new Map<string, string>([[folderId, '']]);
    const known = new Set<string>();
    for (const id of folderIds) {
      if (id === folderId) continue;
      const path = await this.path(scope, id, transaction);
      const relative = path.slice(root.length).join('/') + '/';
      paths.set(id, relative);
      known.add(relative);
    }
    for (const document of documents) {
      if (!isSharedDocumentKey(document.storageKey) || !document.folderId) continue;
      const parent = paths.get(document.folderId);
      if (parent !== undefined) known.add(parent + document.title);
    }
    const change = await this.share.remove(root, 'folder', known, undefined, verifyFolder);
    if (!change && documents.some((document) => isSharedDocumentKey(document.storageKey))) {
      throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Папка с сетевыми документами недоступна.');
    }
    return change;
  }

  async finishChange(change: SharedEntryChange | null, operation: 'rollback' | 'commit'): Promise<void> {
    try {
      await change?.[operation]();
    } catch (error) {
      this.logger.error('Не удалось завершить изменение в сетевой папке.', error, { operation });
    }
  }

  async refresh(
    scope: DocumentScope,
    folderId: string | null,
    actor: DocumentActor,
    partial = false,
  ): Promise<SharedListing> {
    const rollback: Array<() => Promise<void>> = [];
    return this.repository.withTransaction(
      async (transaction) => {
        await this.repository.lockDocumentScope(scope, transaction);
        await this.scopes.resolve(
          {
            runId: scope.mode === 'run' ? scope.runId : null,
            shipmentId: scope.mode === 'shipment' ? scope.shipmentId : null,
            cargoOrderId: scope.mode === 'cargo' ? scope.cargoOrderId : null,
            companyId: scope.mode === 'company' ? scope.companyId : null,
            companyArea: scope.mode === 'company' ? scope.companyArea : undefined,
            draftToken: scope.mode === 'draft' ? scope.draftToken : null,
            operation: 'read',
            actor,
          },
          transaction,
        );
        await this.scopes.assertFolderAccess(folderId, scope, 'read', actor, transaction);
        const documents = await this.repository.listDocuments(scope, folderId, transaction);

        const path = await this.path(scope, folderId, transaction);
        let snapshot = await this.share.list(path);
        if (!snapshot.exists) {
          if (
            documents.some((document) => isSharedDocumentKey(document.storageKey)) ||
            !(await this.share.ensureFolder(path, this.canCreate(scope, folderId, transaction)))
          ) {
            if (!partial)
              throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Папка с сетевыми документами недоступна.');
            const unavailableFiles = documents
              .filter((d) => isSharedDocumentKey(d.storageKey))
              .map(({ id, title }) => ({ id, title, reason: 'missingFolder' as const }));
            await this.record(
              scope,
              actor,
              unavailableFiles.map(({ id, title }) => ({
                target: 'file',
                targetId: id,
                title,
                kind: 'missingFolder',
              })),
              transaction,
            );
            return { files: [], storageIssue: 'missingFolder', unavailableFiles };
          }
          snapshot = await this.share.list(path);
          if (!snapshot.exists)
            throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Не удалось прочитать сетевую папку.');
        }
        const children = await this.repository.listFolders(scope, folderId, transaction);
        const blockedFolderIds = new Set<string>();
        for (const child of children) {
          try {
            const ready = await this.share.ensureFolder(
              [...path, child.title],
              this.canCreate(scope, child.id, transaction),
            );
            if (!ready) blockedFolderIds.add(child.id);
          } catch (error) {
            if (
              !(error instanceof ProcessDocumentsError) ||
              !['DOCUMENT_SHARE_ACCESS_DENIED', 'DOCUMENT_SHARE_UNAVAILABLE', 'DOCUMENT_NAME_CONFLICT'].includes(
                error.code,
              )
            )
              throw error;
            blockedFolderIds.add(child.id);
          }
        }
        // A child may fail independently. Verify the parent again before writing any observations.
        if (blockedFolderIds.size) {
          snapshot = await this.share.list(path);
          if (!snapshot.exists)
            throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Не удалось прочитать сетевую папку.');
        }

        const titles = new Map<string, ProcessDocumentRecord>();
        for (const document of documents) {
          const title = document.title.toLowerCase();
          if (titles.has(title)) {
            throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'В папке CRM есть одинаковые имена файлов.');
          }
          titles.set(title, document);
        }
        const imported = new Map<string, { document: ProcessDocumentRecord; version?: SharedFileVersion }>();
        for (const [title, document] of titles) {
          if (isSharedDocumentKey(document.storageKey)) continue;
          const undo = await this.importDocument([...path, document.title], document);
          rollback.push(undo);
          imported.set(title, { document, version: undo.version });
        }

        if (imported.size) {
          snapshot = await this.share.list(path);
        }
        const present = new Set(snapshot.present.map((title) => title.toLowerCase()));
        if (present.size !== snapshot.present.length) {
          throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'В сетевой папке есть одинаковые имена файлов.');
        }
        const readable = new Map(snapshot.files.map((file) => [file.title.toLowerCase(), file]));
        if (imported.size) {
          const originals: string[] = [];
          for (const [title, { document, version }] of imported) {
            const copy = readable.get(title);
            if (!copy || copy.size !== document.fileSize || (version && copy.identity !== version.identity)) {
              throw new ProcessDocumentsError(
                'DOCUMENT_SHARE_UNAVAILABLE',
                'Не удалось проверить скопированные документы.',
              );
            }
            const storageKey = sharedDocumentKey(document.id);
            await this.repository.replaceDocumentStorageKey(document.id, storageKey, transaction);
            titles.set(title, { ...document, storageKey });
            originals.push(document.storageKey);
          }
          const unused = await this.repository.unreferencedStorageKeys(originals, transaction);
          if (unused.length) await this.storage.enqueueDeletion(unused, transaction);
        }
        const unavailableFiles: UnavailableFile[] = [];
        const observations: DocumentChange[] = [];
        for (const [title, document] of titles) {
          const missing = !present.has(title);
          if (!readable.has(title)) {
            unavailableFiles.push({
              id: document.id,
              title: document.title,
              reason: missing ? 'missingFile' : 'unreadable',
            });
          }
          if (missing || readable.has(title)) {
            observations.push({
              target: 'file',
              targetId: document.id,
              title: document.title,
              kind: missing ? 'missingFile' : 'returned',
            });
          }
        }
        await this.record(scope, actor, observations, transaction);
        const childNames = new Set(children.map(({ title }) => title.toLowerCase()));
        const result: ProcessDocumentRecord[] = [];
        for (const entry of snapshot.files) {
          if (childNames.has(entry.title.toLowerCase())) continue;
          let document = titles.get(entry.title.toLowerCase());
          if (!document) {
            const id = this.identifiers.generate();
            document = await this.repository.createDocument(
              {
                id,
                title: entry.title,
                originalFilename: entry.title,
                scope,
                folderId,
                storageKey: sharedDocumentKey(id),
                mimeType: entry.mimeType,
                fileSize: entry.size,
                actorId: null,
              },
              transaction,
            );
          }
          const metadata = {
            title: entry.title,
            mimeType: entry.mimeType,
            fileSize: entry.size,
            updatedAt: entry.updatedAt,
          };
          const previousTime = document.updatedAt ? new Date(document.updatedAt).getTime() : undefined;
          const diskTime = entry.updatedAt.getTime();
          if (
            document.title !== entry.title ||
            document.mimeType !== entry.mimeType ||
            document.fileSize !== entry.size ||
            previousTime !== diskTime
          ) {
            // SMB не передаёт автора. Не записываем читателя как редактора и не стираем
            // редактора при первой сверке времени после загрузки или переименования в CRM.
            // У старых записей время в БД могло опережать запись на диск. Для подтверждённой
            // копии после переименования замена файлом с более ранней датой тоже является изменением.
            const changedTime =
              previousTime !== undefined &&
              previousTime !== diskTime &&
              (previousTime < diskTime || document.fileProperties?.renamedModifiedAt === previousTime);
            const externalChange =
              !imported.has(entry.title.toLowerCase()) &&
              (document.title !== entry.title || document.fileSize !== entry.size || changedTime);
            await this.repository.updateDocumentMetadata(
              document.id,
              metadata,
              transaction,
              externalChange ? null : undefined,
            );
            if (externalChange) document = { ...document, updatedByName: '' };
          }
          result.push({ ...document, ...metadata, sharedIdentity: entry.identity });
        }
        return { files: result, blockedFolderIds, ...(unavailableFiles.length && { unavailableFiles }) };
      },
      async () => {
        for (const cleanup of rollback.reverse()) {
          try {
            await cleanup();
          } catch (cleanupError) {
            this.logger.error('Не удалось отменить копирование документа в сетевую папку.', cleanupError);
          }
        }
      },
    );
  }

  private async path(scope: DocumentScope, folderId: string | null, tx?: TransactionContext): Promise<string[]> {
    const breadcrumbs = await this.scopes.getBreadcrumbs(folderId, scope, tx);
    return [...this.ownerPath(scope), ...breadcrumbs.map(({ title }) => title)];
  }

  ownerPath(scope: DocumentScope): string[] {
    switch (scope.mode) {
      case 'run':
        return ['Рейсы', scope.runId];
      case 'shipment':
        return ['Поставки', scope.shipmentId];
      case 'cargo':
        return ['Карго', scope.cargoOrderId];
      case 'company': {
        const path = ['Компании', scope.companyId];
        if (scope.companyArea === 'company') return [...path, 'Файлы'];
        if (scope.companyArea === 'permits') return [...path, 'Разрешительные документы'];
        if (scope.companyArea?.startsWith('contract:')) {
          return [...path, 'Договоры', scope.companyArea.slice('contract:'.length), 'Дополнительные соглашения'];
        }
        return [...path, 'Общие'];
      }
      case 'draft':
        throw new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Сетевая папка черновика недоступна.');
    }
  }
}
