/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { documentStorageOwnerPath } from './documentStorageOwnerPath';
import { MAX_DOCUMENT_UPLOAD_ENTRIES } from '../../contracts/processDocuments';
import {
  assertSafeUploadName,
  createUniqueDocumentName,
  splitRelativeDocumentName,
} from '../domain/documents/DocumentName';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import { DocumentFolderService } from './DocumentFolderService';
import { DocumentScopeService } from './DocumentScopeService';
import type { SharedProcessDocuments } from './SharedProcessDocuments';
import {
  isSharedDocumentKey,
  sharedDocumentKey,
  type RegisterFolderRollback,
  type SharedFileVersion,
} from './ports/DocumentShare';
import { assertRecordMatchesScope } from '../domain/documents/DocumentScope';
import type {
  ApplicationLogger,
  DocumentStorage,
  IdentifierGenerator,
  StorageKeyGenerator,
} from './ports/DocumentStorage';
import type {
  DocumentActor,
  DocumentFilePropertyChanges,
  DocumentFolderRecord,
  ProcessDocumentRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from './ports/ProcessDocumentsRepository';

export interface UploadedDocumentFile {
  path: string;
  originalName: string;
  mimeType: string;
  size: number;
}

import type { CompanyDocumentTarget } from '../domain/documents/DocumentScope';

export interface UploadProcessDocumentsInput extends CompanyDocumentTarget {
  shipmentId: string | null;
  draftToken: string | null;
  folderId: string | null;
  files: UploadedDocumentFile[];
  emptyFolders?: string[];
  exactNames?: boolean;
  actor: DocumentActor;
}

export interface UploadProcessDocumentsResult {
  folders: DocumentFolderRecord[];
  files: ProcessDocumentRecord[];
}

export class UploadProcessDocuments {
  constructor(
    private readonly repository: ProcessDocumentsRepository,
    private readonly storage: DocumentStorage,
    private readonly storageKeyGenerator: StorageKeyGenerator,
    private readonly identifierGenerator: IdentifierGenerator,
    private readonly scopeService: DocumentScopeService,
    private readonly folderService: DocumentFolderService,
    private readonly logger: ApplicationLogger,
    private readonly shared?: SharedProcessDocuments,
  ) {}

  async assertDestination(input: Omit<UploadProcessDocumentsInput, 'files'>, transaction?: TransactionContext) {
    const scope = await this.scopeService.resolve({ ...input, operation: 'write' }, transaction);
    await this.scopeService.requireFolder(input.folderId, scope, transaction);
    await this.scopeService.assertFolderAccess(input.folderId, scope, 'write', input.actor, transaction);
    return scope;
  }

  private async lockForEdit(expected: ProcessDocumentRecord, actor: DocumentActor, tx: TransactionContext) {
    if (!this.shared || !isSharedDocumentKey(expected.storageKey)) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Файл недоступен для замены.');
    }
    const scope = await this.scopeService.resolveForDocument(expected, null, 'write', actor, tx);
    await this.repository.lockDocumentScope(scope, tx);
    const current = await this.scopeService.requireDocument(expected.id, tx);
    assertRecordMatchesScope(current, scope);
    await this.scopeService.resolveForDocument(current, null, 'write', actor, tx);
    await this.scopeService.resolveForDocument(current, null, 'delete', actor, tx);
    if (
      current.title !== expected.title ||
      current.folderId !== expected.folderId ||
      current.storageKey !== expected.storageKey ||
      current.fileSize !== expected.fileSize ||
      new Date(current.updatedAt ?? 0).getTime() !== new Date(expected.updatedAt ?? 0).getTime()
    ) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Документ изменился. Обновите папку.');
    }
    return { scope, current };
  }

  async updateSharedProperties(
    expected: ProcessDocumentRecord,
    changes: DocumentFilePropertyChanges,
    actor: DocumentActor,
  ) {
    await this.repository.withTransaction(async (tx) => {
      const { current } = await this.lockForEdit(expected, actor, tx);
      const properties = { ...current.fileProperties };
      for (const key of ['created', 'accessed', 'modified', 'attributes'] as const) {
        const value = changes[key];
        if (value === undefined) continue;
        if (value === null) delete properties[key];
        else Object.assign(properties, { [key]: value });
      }
      // The SMB modification time is the version used to detect concurrent changes.
      if (changes.modified === null) delete properties.contentModifiedAt;
      else if (changes.modified) properties.contentModifiedAt = new Date(current.updatedAt ?? 0).getTime();
      await this.repository.updateFileProperties(current.id, properties, tx);
    });
  }

  async replaceShared(expected: ProcessDocumentRecord, file: UploadedDocumentFile, actor: DocumentActor) {
    const shared = this.shared;
    if (!shared || file.originalName !== expected.title) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Файл недоступен для замены.');
    }
    await shared.edit(async (tx, record) => {
      const { scope, current } = await this.lockForEdit(expected, actor, tx);
      const previous = await shared.removeFile(
        scope,
        { ...current, sharedIdentity: expected.sharedIdentity },
        tx,
        true,
      );
      if (!previous) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Документ больше не существует.');
      record(previous);
      const undo = await shared.store(scope, current.folderId, current.title, file.path, tx);
      record({
        commit: previous.commit,
        rollback: async () => {
          await undo();
          await previous.rollback();
        },
      });
      await this.repository.updateDocumentMetadata(
        current.id,
        {
          title: current.title,
          mimeType: file.mimeType,
          fileSize: file.size,
          updatedAt: undo.version ? new Date(undo.version.modified) : new Date(),
        },
        tx,
        actor.userId,
      );
    });
  }

  async execute(
    input: UploadProcessDocumentsInput,
    outer?: { transaction: TransactionContext; onRollback(cleanup: () => Promise<void>): void },
  ): Promise<UploadProcessDocumentsResult> {
    const emptyFolders = input.emptyFolders ?? [];
    if (!input.files.length && !emptyFolders.length) {
      throw new ProcessDocumentsError('FILES_REQUIRED', 'Файлы не выбраны.');
    }

    for (const file of input.files) assertSafeUploadName(file.originalName);
    if (input.files.length + emptyFolders.length > MAX_DOCUMENT_UPLOAD_ENTRIES) {
      throw new ProcessDocumentsError(
        'INVALID_UPLOAD',
        `Можно загрузить не более ${MAX_DOCUMENT_UPLOAD_ENTRIES} файлов и папок за раз.`,
      );
    }
    for (const folder of emptyFolders) assertSafeUploadName(folder);

    const storedKeys: string[] = [];
    const rollbackSharedUploads: Array<() => Promise<void>> = [];
    const onFolderRollback: RegisterFolderRollback =
      outer?.onRollback ?? ((cleanup) => rollbackSharedUploads.push(cleanup));

    const persist = async (transaction: TransactionContext) => {
      const destination = await this.scopeService.resolve({ ...input, operation: 'write' }, transaction);
      await this.repository.lockDocumentScope(destination, transaction);
      const scope = await this.assertDestination(input, transaction);
      const shared = this.shared?.supports(scope) ? this.shared : undefined;
      const createdFolders: DocumentFolderRecord[] = [];
      const createdFiles: ProcessDocumentRecord[] = [];
      const folderCache = new Map<string, string>();
      const checkExactName = async (parent: string | null, name: string, files: string[]) => {
        const names = [...(await this.repository.listFolderTitles(scope, parent, transaction)), ...files];
        if (names.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
          throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'Имя уже используется.');
        }
      };
      for (const name of emptyFolders) {
        const path = name.split(/[\\/]/).map((part) => part.trim());
        if (input.exactNames) {
          const title = path[path.length - 1];
          const parent = await this.folderService.createPath(
            scope,
            input.folderId,
            path.slice(0, -1),
            input.actor,
            folderCache,
            transaction,
            onFolderRollback,
          );
          await checkExactName(
            parent.folderId,
            title,
            await this.repository.listDocumentTitles(scope, parent.folderId, transaction),
          );
          createdFolders.push(
            ...parent.created,
            await this.folderService.create(scope, title, parent.folderId, input.actor, transaction, onFolderRollback),
          );
          continue;
        }
        const uploadedFolder = await this.folderService.createPath(
          scope,
          input.folderId,
          path,
          input.actor,
          folderCache,
          transaction,
          onFolderRollback,
        );
        createdFolders.push(...uploadedFolder.created);
      }

      for (const file of input.files) {
        const { folders, filename } = splitRelativeDocumentName(file.originalName);
        const uploadFolder = await this.folderService.createPath(
          scope,
          input.folderId,
          folders,
          input.actor,
          folderCache,
          transaction,
          onFolderRollback,
        );
        createdFolders.push(...uploadFolder.created);

        const existingTitles = await this.repository.listDocumentTitles(scope, uploadFolder.folderId, transaction);
        if (input.exactNames) await checkExactName(uploadFolder.folderId, filename, existingTitles);
        const title = createUniqueDocumentName(filename, existingTitles, true);
        const id = this.identifierGenerator.generate();
        const storageKey = shared
          ? sharedDocumentKey(id)
          : this.storageKeyGenerator.generate(documentStorageOwnerPath(scope), filename);

        let version: SharedFileVersion | undefined;
        try {
          if (shared) {
            const undo = await shared.store(scope, uploadFolder.folderId, title, file.path, transaction);
            rollbackSharedUploads.push(undo);
            version = undo.version;
          } else {
            await this.storage.store({
              key: storageKey,
              filePath: file.path,
              size: file.size,
              contentType: file.mimeType,
            });
            storedKeys.push(storageKey);
          }
        } catch (error) {
          if (shared && error instanceof ProcessDocumentsError) throw error;
          this.logger.error('Не удалось загрузить объект в хранилище документов', error, { storageKey });
          throw new ProcessDocumentsError('STORAGE_UPLOAD_FAILED', 'Не удалось загрузить файл в хранилище документов.');
        }

        const document = await this.repository.createDocument(
          {
            id,
            updatedAt: version && new Date(version.modified),
            title,
            originalFilename: filename,
            scope,
            folderId: uploadFolder.folderId,
            storageKey,
            mimeType: file.mimeType || 'application/octet-stream',
            fileSize: file.size,
            actorId: input.actor.userId,
          },
          transaction,
        );
        createdFiles.push(version ? { ...document, sharedIdentity: version.identity } : document);
      }

      return { folders: createdFolders, files: createdFiles };
    };
    const compensate = async () => {
      // Remove files and nested folders before their parents. An occupied folder stays on disk.
      for (const rollback of rollbackSharedUploads.reverse()) {
        try {
          await rollback();
        } catch (error) {
          this.logger.error('Не удалось завершить откат загрузки в сетевую папку.', error);
        }
      }
      await Promise.all(
        storedKeys.map(async (storageKey) => {
          try {
            await this.storage.delete(storageKey);
          } catch (compensationError) {
            this.logger.error('Не удалось удалить объект после отката загрузки документа', compensationError, {
              storageKey,
            });
          }
        }),
      );
    };
    if (!outer) return this.repository.withTransaction(persist, compensate);
    try {
      const result = await persist(outer.transaction);
      outer.onRollback(compensate);
      return result;
    } catch (error) {
      await compensate();
      throw error;
    }
  }
}
