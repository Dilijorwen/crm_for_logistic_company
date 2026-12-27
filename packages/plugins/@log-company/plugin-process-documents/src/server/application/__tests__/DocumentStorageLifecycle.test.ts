/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import { DocumentIntegrity } from '../DocumentIntegrity';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { AttachDraftDocumentsToProcess } from '../AttachDraftDocumentsToProcess';
import { DownloadProcessDocument } from '../DownloadProcessDocument';
import { DocumentLinks } from '../DocumentLinks';
import { DeleteProcessDocumentsForProcess } from '../DeleteProcessDocumentsForProcess';
import { DeleteProcessDocument } from '../DeleteProcessDocument';
import { DeleteProcessDocumentFolder } from '../DeleteProcessDocumentFolder';
import { DocumentDeletionVersions } from '../DocumentDeletionVersions';
import { GetProcessDocumentFolderDeleteSummary } from '../GetProcessDocumentFolderDeleteSummary';
import { DocumentFolderService } from '../DocumentFolderService';
import { DocumentScopeService } from '../DocumentScopeService';
import { FormDocumentChanges } from '../FormDocumentChanges';
import { ListProcessDocuments } from '../ListProcessDocuments';
import { RenameProcessDocumentEntry } from '../RenameProcessDocumentEntry';
import { SharedProcessDocuments } from '../SharedProcessDocuments';
import { UploadProcessDocuments } from '../UploadProcessDocuments';
import type { DocumentShare, SharedDocumentFile, SharedEntryChange } from '../ports/DocumentShare';
import type { DocumentStorage } from '../ports/DocumentStorage';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { recordMatchesScope, type DocumentScope } from '../../domain/documents/DocumentScope';
import { MountedDocumentShare } from '../../infrastructure/storage/MountedDocumentShare';
import { NocoBaseProcessDocumentsRepository } from '../../infrastructure/persistence/nocobase/NocoBaseProcessDocumentsRepository';
import type {
  CreateDocumentRecordInput,
  CreateFolderRecordInput,
  DocumentFolderRecord,
  DocumentActor,
  ProcessDocumentRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from '../ports/ProcessDocumentsRepository';

const actor: DocumentActor = { userId: 'user-1', isRoot: true, authorizationContext: null };

function scopeRecord(scope: DocumentScope) {
  return {
    shipmentId: scope.mode === 'shipment' ? scope.shipmentId : null,
    runId: scope.mode === 'run' ? scope.runId : null,
    draftToken: scope.mode === 'draft' ? scope.draftToken : null,
    cargoOrderId: scope.mode === 'cargo' ? scope.cargoOrderId : null,
    companyId: scope.mode === 'company' ? scope.companyId : null,
    companyArea: scope.mode === 'company' ? scope.companyArea : undefined,
  };
}

function storageTransaction(lostResponse?: 'committed' | 'aborted' | 'in progress') {
  const repository = new NocoBaseProcessDocumentsRepository({
    db: {
      logger: { error: vi.fn() },
      sequelize: {
        getDialect: () => 'postgres',
        query: async (sql: string) => [[sql.includes('pg_current_xact_id') ? { xid: '7' } : { status: lostResponse }]],
        transaction: async (work: (transaction: TransactionContext) => Promise<unknown>) => {
          const result = await work({});
          if (lostResponse) throw new Error('Потерян ответ БД');
          return result;
        },
      },
    },
  } as unknown as Plugin);
  return repository.withTransaction.bind(repository);
}

function dependencies(
  share?: DocumentShare,
  importDocument: ConstructorParameters<typeof SharedProcessDocuments>[4] = vi.fn(),
) {
  const documents: ProcessDocumentRecord[] = [];
  const folders: DocumentFolderRecord[] = [];
  const storedKeys = new Set<string>();
  const createDocument = vi.fn(async (input: CreateDocumentRecordInput): Promise<ProcessDocumentRecord> => {
    const document: ProcessDocumentRecord = {
      id: input.id,
      title: input.title,
      originalFilename: input.originalFilename,
      ...scopeRecord(input.scope),
      folderId: input.folderId,
      storageKey: input.storageKey,
      mimeType: input.mimeType,
      fileSize: input.fileSize,
      updatedAt: input.updatedAt,
      createdById: input.actorId,
    };
    documents.push(document);
    return document;
  });
  const repository = {
    withTransaction: storageTransaction(),
    lockDocumentScope: async () => undefined,
    shipmentExists: async () => true,
    listDocumentTitles: async (scope: DocumentScope, folderId: string | null) =>
      documents
        .filter((item) => item.folderId === folderId && recordMatchesScope(item, scope))
        .map(({ title }) => title),
    listDocuments: async (scope: DocumentScope, folderId: string | null) =>
      documents.filter((item) => item.folderId === folderId && recordMatchesScope(item, scope)),
    listDocumentsInFolders: async (scope: DocumentScope, folderIds: string[]) =>
      documents.filter((item) => item.folderId && folderIds.includes(item.folderId) && recordMatchesScope(item, scope)),
    hasSharedDocuments: async (scope: DocumentScope, folderId: string | null) => {
      const ids = folderId
        ? [folderId, ...(await scopeService.collectDescendants(folderId, scope)).map(({ id }) => id)]
        : null;
      return documents.some(
        (file) =>
          file.storageKey.startsWith('smb:') &&
          recordMatchesScope(file, scope) &&
          (!ids || (file.folderId && ids.includes(file.folderId))),
      );
    },
    findDocumentById: async (id: string) => documents.find((item) => item.id === id) ?? null,
    deleteDocument: async (id: string) => {
      const index = documents.findIndex((item) => item.id === id);
      if (index >= 0) documents.splice(index, 1);
    },
    replaceDocumentStorageKey: async (id: string, key: string) => {
      const index = documents.findIndex((item) => item.id === id);
      if (index >= 0) documents[index] = { ...documents[index], storageKey: key };
    },
    unreferencedStorageKeys: async (keys: string[]) =>
      keys.filter((key) => !documents.some((document) => document.storageKey === key)),
    updateDocumentMetadata: vi.fn(async (id: string, metadata: Partial<ProcessDocumentRecord>) => {
      const index = documents.findIndex((item) => item.id === id);
      if (index >= 0) documents[index] = { ...documents[index], ...metadata };
    }),
    updateFileProperties: vi.fn(async (id: string, fileProperties: ProcessDocumentRecord['fileProperties']) => {
      const index = documents.findIndex((item) => item.id === id);
      if (index >= 0) documents[index] = { ...documents[index], fileProperties };
    }),
    listFolderTitles: async (scope: DocumentScope, parentFolderId: string | null) =>
      folders
        .filter((folder) => folder.parentFolderId === parentFolderId && recordMatchesScope(folder, scope))
        .map(({ title }) => title),
    listFolders: async (scope: DocumentScope, parentFolderId: string | null) =>
      folders.filter((folder) => folder.parentFolderId === parentFolderId && recordMatchesScope(folder, scope)),
    listChildFolders: async (scope: DocumentScope, parentFolderId: string) =>
      folders.filter((folder) => folder.parentFolderId === parentFolderId && recordMatchesScope(folder, scope)),
    findFolderById: async (id: string) => folders.find((folder) => folder.id === id) ?? null,
    createFolder: async (input: CreateFolderRecordInput) => {
      const folder = {
        id: input.id,
        title: input.title,
        ...scopeRecord(input.scope),
        parentFolderId: input.parentFolderId,
        createdById: input.actorId,
      };
      folders.push(folder);
      return folder;
    },
    deleteFolder: async (id: string) => {
      const index = folders.findIndex((item) => item.id === id);
      if (index >= 0) folders.splice(index, 1);
    },
    renameEntry: async (kind: 'file' | 'folder', id: string, title: string) => {
      const entries: readonly (ProcessDocumentRecord | DocumentFolderRecord)[] = kind === 'file' ? documents : folders;
      const item = entries.find((entry) => entry.id === id);
      if (item) item.title = title;
    },
    createDocument,
    listFoldersByOwner: async (owner: DocumentScope) => folders.filter((item) => recordMatchesScope(item, owner)),
    listDocumentsByOwner: async (owner: DocumentScope) => documents.filter((item) => recordMatchesScope(item, owner)),
    deleteDocumentsByOwner: vi.fn(async () => undefined),
    deleteFoldersByOwner: vi.fn(async () => undefined),
    attachDraftToShipment: async (draftToken: string, shipmentId: string) => {
      for (const document of [...documents, ...folders].filter((item) => item.draftToken === draftToken)) {
        document.shipmentId = shipmentId;
        document.draftToken = null;
      }
    },
  } as unknown as ProcessDocumentsRepository;
  const storage: DocumentStorage = {
    open: async () => undefined,
    store: async ({ key }) => {
      storedKeys.add(key);
    },
    enqueuePrefixDeletion: async (prefix) => {
      for (const key of storedKeys) if (key.startsWith(prefix)) storedKeys.delete(key);
    },
    delete: async (key) => storedKeys.delete(key),
    enqueueDeletion: async (keys) => {
      for (const key of keys) storedKeys.delete(key);
    },
  };
  const logger = { warn: vi.fn(), error: vi.fn() };
  let nextId = 0;
  const identifiers = { generate: () => `document-${++nextId}` };
  const assertAccess = vi.fn(async () => undefined);
  const scopeService = new DocumentScopeService(repository, {
    assertAccess,
    assertRunAccess: assertAccess,
    assertCompanyAccess: assertAccess,
    assertCargoOrderAccess: assertAccess,
  });
  const journal = {
    record: vi.fn(),
    history: vi.fn(),
    sharedIds: vi.fn(async () => documents.filter((d) => d.storageKey.startsWith('smb:')).map((d) => d.id)),
  };
  const shared = share
    ? new SharedProcessDocuments(share, repository, scopeService, identifiers, importDocument, logger, storage, journal)
    : undefined;
  const folderService = new DocumentFolderService(repository, scopeService, identifiers, shared);
  const versions = new DocumentDeletionVersions((value) => createHash('sha256').update(value).digest('hex'));
  const upload = new UploadProcessDocuments(
    repository,
    storage,
    { generate: (ownerPath, filename) => `${ownerPath}/generated-${filename}` },
    identifiers,
    scopeService,
    folderService,
    logger,
    shared,
  );
  return {
    journal,
    integrity: (storage: MountedDocumentShare) =>
      new DocumentIntegrity(repository, scopeService, journal, storage, (value) => value, shared),
    repository,
    storedKeys,
    createDocument,
    upload,
    folderService,
    scopeService,
    assertAccess,
    list: new ListProcessDocuments(repository, scopeService, shared),
    download: new DownloadProcessDocument(scopeService, storage, shared),
    rename: new RenameProcessDocumentEntry(repository, scopeService, shared),
    versions,
    summary: new GetProcessDocumentFolderDeleteSummary(repository, scopeService, versions, shared),
    deleteFile: new DeleteProcessDocument(repository, scopeService, storage, versions, shared),
    deleteFolder: new DeleteProcessDocumentFolder(repository, scopeService, storage, versions, shared),
    cleanup: new DeleteProcessDocumentsForProcess(repository, storage, shared),
  };
}

describe('document storage lifecycle', () => {
  it.each(['committed', 'aborted', 'in progress'] as const)(
    'удаляет загруженный объект только при подтверждённом откате (%s)',
    async (status) => {
      const deps = dependencies();
      deps.repository.withTransaction = storageTransaction(status);
      const save = deps.upload.execute({
        shipmentId: '42',
        folderId: null,
        draftToken: null,
        actor,
        files: [{ path: '/tmp/act.pdf', originalName: 'Акт.pdf', mimeType: 'application/pdf', size: 10 }],
      });
      if (status === 'committed') await expect(save).resolves.toMatchObject({ files: [{ title: 'Акт.pdf' }] });
      else await expect(save).rejects.toThrow('Потерян ответ БД');
      expect(deps.storedKeys.size).toBe(status === 'aborted' ? 0 : 1);
    },
  );

  it.each([false, true])(
    'при откате отдельной загрузки убирает только новые пустые папки, exactNames=%s',
    async (exactNames) => {
      const root = await mkdtemp(join(tmpdir(), 'crm-upload-rollback-'));
      try {
        await writeFile(join(root, '.crm-smb-share'), '');
        const source = join(root, 'test.txt');
        await writeFile(source, 'CRM');
        const owner = join(root, 'Поставки', '42');
        await mkdir(join(owner, 'Ранее созданная'), { recursive: true });
        const deps = dependencies(new MountedDocumentShare(root));
        deps.createDocument.mockImplementationOnce(async () => {
          await writeFile(join(owner, 'Занятая', 'Коллега.txt'), 'NEW');
          throw new Error('Отказ записи документа');
        });
        await expect(
          deps.upload.execute({
            shipmentId: '42',
            draftToken: null,
            folderId: null,
            actor,
            exactNames,
            emptyFolders: ['Ранее созданная', 'Занятая', 'Архив/Пустая'],
            files: [{ path: source, originalName: 'Акты/Май/Документ.txt', mimeType: 'text/plain', size: 3 }],
          }),
        ).rejects.toThrow('Отказ записи документа');
        expect((await readdir(owner)).sort()).toEqual(['Занятая', 'Ранее созданная']);
        expect(await readFile(join(owner, 'Занятая', 'Коллега.txt'), 'utf8')).toBe('NEW');
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    },
  );

  it('сохраняет подтверждённую загрузку и замену через WebDAV при потере ответа БД', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-share-commit-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), 'test');
      const deps = dependencies(new MountedDocumentShare(root));
      deps.repository.withTransaction = storageTransaction('committed');
      const target = { runId: '12', shipmentId: null, folderId: null, draftToken: null, actor };
      const file = { path: join(root, 'source'), originalName: 'Акт.txt', size: 3, mimeType: 'text/plain' };
      await writeFile(file.path, 'old');
      const path = join(root, 'Рейсы', '12', file.originalName);
      const result = await deps.upload.execute({ ...target, files: [file] }).catch((error: unknown) => error);
      expect(await readFile(path, 'utf8')).toBe('old');
      expect(result).toMatchObject({ files: [{ title: file.originalName }] });
      const current = (await deps.list.execute(target)).files[0];
      await writeFile(file.path, 'new');
      await deps.upload.replaceShared(current, file, actor);
      expect(await readFile(path, 'utf8')).toBe('new');
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('сохраняет копию на диске после подтверждённого переноса из MinIO без ответа COMMIT', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-import-commit-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), 'test');
      const share = new MountedDocumentShare(root);
      const source = join(root, 'source');
      await writeFile(source, 'old');
      const deps = dependencies(share, (path) => share.store(path, source, async () => true));
      deps.repository.withTransaction = storageTransaction('committed');
      await deps.createDocument({
        id: '7',
        scope: { mode: 'run', runId: '12' },
        storageKey: 'runs/12/original.txt',
        originalFilename: 'Акт.txt',
        title: 'Акт.txt',
        fileSize: 3,
        mimeType: 'text/plain',
        folderId: null,
        actorId: actor.userId,
      });
      const result = await deps.list
        .execute({ runId: '12', shipmentId: null, draftToken: null, folderId: null, actor })
        .catch((error: unknown) => error);
      expect(await readFile(join(root, 'Рейсы', '12', 'Акт.txt'), 'utf8')).toBe('old');
      expect(result).toMatchObject({ files: [{ id: '7', storageKey: 'smb:7' }] });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('сохраняет оригинал в MinIO при подмене копии до завершения импорта', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-import-replaced-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), 'test');
      const share = new MountedDocumentShare(root);
      const source = join(root, 'source');
      await writeFile(source, 'old');
      const deps = dependencies(share, async (path) => {
        const undo = await share.store(path, source);
        await writeFile(source, 'new');
        await rename(source, join(root, ...path));
        return undo;
      });
      const storageKey = 'shipments/drafts/first/original.txt';
      deps.storedKeys.add(storageKey);
      await deps.createDocument({
        id: '7',
        scope: { mode: 'shipment', shipmentId: '42' },
        storageKey,
        originalFilename: 'Акт.txt',
        title: 'Акт.txt',
        fileSize: 3,
        mimeType: 'text/plain',
        folderId: null,
        actorId: actor.userId,
      });
      await expect(
        deps.list.execute({ shipmentId: '42', draftToken: null, folderId: null, actor }),
      ).rejects.toMatchObject({
        code: 'DOCUMENT_SHARE_UNAVAILABLE',
      });
      expect((await deps.repository.findDocumentById('7'))?.storageKey).toBe(storageKey);
      expect(deps.storedKeys.has(storageKey)).toBe(true);
      expect(await readFile(join(root, 'Поставки', '42', 'Акт.txt'), 'utf8')).toBe('new');
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('создаёт отдельную папку при импорте одноимённого каталога, но сохраняет адресную загрузку в исходной', async () => {
    const { upload } = dependencies();
    const save = (originalName: string, folderId: string | null = null) =>
      upload.execute(
        {
          shipmentId: '42',
          draftToken: null,
          folderId,
          actor,
          files: [{ path: 'source', originalName, mimeType: 'text/plain', size: 3 }],
        },
        { transaction: {}, onRollback: vi.fn() },
      );
    const original = await save('Акты/Первый.txt');
    const imported = await save('Акты/Второй.txt');
    const addressed = await save('Третий.txt', original.folders[0].id);
    expect(imported.folders.map(({ title }) => title)).toEqual(['Акты (1)']);
    expect(imported.files[0].folderId).toBe(imported.folders[0].id);
    expect(imported.files[0].folderId).not.toBe(original.folders[0].id);
    expect(addressed.files[0].folderId).toBe(original.folders[0].id);
  });

  it('сохраняет новые вложения в подкаталоге и требует повторно проверить папку перед удалением', async () => {
    const deps = dependencies();
    const owner = { shipmentId: '42', draftToken: null, folderId: null, actor };
    const upload = (originalName: string, folderId: string | null) =>
      deps.upload.execute({
        ...owner,
        folderId,
        files: [{ path: 'source', originalName, mimeType: 'text/plain', size: 3 }],
      });
    const { folders, files } = await upload('Акты/Май/Первый.txt', null);
    const input = { folderId: folders[0].id, draftToken: null, actor };
    const form = { collection: 'shipments' as const, recordId: '42', transaction: {}, recordChange: vi.fn() };
    const preview = await deps.summary.execute(input);
    expect(preview).toMatchObject({ title: 'Акты', files: 1, folders: 1 });
    expect(preview.deletionVersion).toMatch(/^[a-f0-9]{64}$/);
    const remove = (deletionVersion: string) => deps.deleteFolder.execute({ ...input, deletionVersion }, form);
    await upload('От коллеги.txt', files[0].folderId);
    await expect(remove(preview.deletionVersion)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
    expect(deps.storedKeys.size).toBe(2);
    const reviewed = await deps.summary.execute(input);
    expect(reviewed.files).toBe(2);
    await deps.repository.renameEntry('file', files[0].id, 'Изменён.txt', actor.userId, form.transaction);
    await expect(remove(reviewed.deletionVersion)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
    expect(deps.storedKeys.size).toBe(2);
    const latest = await deps.summary.execute(input);
    await upload('Отдельный.txt', null);
    await remove(latest.deletionVersion);
    expect(deps.storedKeys.size).toBe(1);
    expect(await deps.repository.findFolderById(input.folderId)).toBeNull();
  });

  it('отклоняет старую версию одного файла после переименования, даже если его ID не менялся', async () => {
    const deps = dependencies();
    const { files } = await deps.upload.execute({
      shipmentId: '42',
      draftToken: null,
      actor,
      folderId: null,
      files: [{ path: 'source', originalName: 'Акт.txt', mimeType: 'text/plain', size: 3 }],
    });
    const target = { documentId: files[0].id, draftToken: null, actor };
    const deletionVersion = deps.versions.file(files[0]);
    const form = { collection: 'shipments' as const, recordId: '42', transaction: {}, recordChange: vi.fn() };
    await deps.repository.renameEntry('file', target.documentId, 'Другой.txt', actor.userId, form.transaction);
    await expect(deps.deleteFile.execute({ ...target, deletionVersion }, form)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_CONFLICT',
    });
    expect(deps.storedKeys.size).toBe(1);
    const current = await deps.scopeService.requireDocument(target.documentId);
    await deps.deleteFile.execute({ ...target, deletionVersion: deps.versions.file(current) }, form);
    expect(deps.storedKeys.size).toBe(0);
  });

  it('откатывает перенос папки при изменении SMB-файла без синхронизации с CRM', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-folder-version-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), '');
      const source = join(root, 'test.txt');
      await writeFile(source, 'CRM');
      const deps = dependencies(new MountedDocumentShare(root));
      const { folders } = await deps.upload.execute({
        shipmentId: '42',
        draftToken: null,
        actor,
        folderId: null,
        files: [{ path: source, originalName: 'Акты/Май/Документ.txt', mimeType: 'text/plain', size: 3 }],
      });
      const folder = { folderId: folders[0].id, draftToken: null, actor };
      const { deletionVersion } = await deps.summary.execute(folder);
      const parent = join(root, 'Поставки', '42');
      const file = join(parent, 'Акты', 'Май', 'Документ.txt');
      await writeFile(file, 'NEW');
      await utimes(file, 1700000000, 1700000000);
      await expect(deps.deleteFolder.execute({ ...folder, deletionVersion })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      expect(await readFile(file, 'utf8')).toBe('NEW');
      expect(await readdir(parent)).toEqual(['Акты']);
      const current = await deps.summary.execute(folder);
      expect(current.files).toBe(1);
      await deps.deleteFolder.execute({ ...folder, deletionVersion: current.deletionVersion });
      expect(await readdir(parent)).toEqual([]);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('отклоняет старое подтверждение удаления файла или папки после подмены с тем же размером и датой', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-file-identity-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), '');
      const source = join(root, 'test.txt');
      await writeFile(source, 'AAA');
      const share = new MountedDocumentShare(root);
      const deps = dependencies(share);
      const request = { shipmentId: '42', draftToken: null, folderId: null, actor };
      const { folders, files: uploaded } = await deps.upload.execute({
        ...request,
        files: [{ path: source, originalName: 'Акты/Документ.txt', mimeType: 'text/plain', size: 3 }],
      });
      const folder = { ...request, folderId: folders[0].id };
      const path = join(root, 'Поставки', '42', 'Акты', 'Документ.txt');
      const listing = await deps.list.execute(folder);
      expect(deps.versions.file(uploaded[0])).toBe(deps.versions.file(listing.files[0]));
      await utimes(path, 1700000000, 1700000000);
      const { files } = await deps.list.execute(folder);
      const deletionVersion = deps.versions.file(files[0]);
      const preview = await deps.summary.execute(folder);
      const target = { documentId: files[0].id, draftToken: null, actor };
      await writeFile(source, 'BBB');
      await utimes(source, 1700000000, 1700000000);
      await rename(source, path);
      await expect(deps.deleteFile.execute({ ...target, deletionVersion })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      await expect(
        deps.deleteFolder.execute({ ...folder, deletionVersion: preview.deletionVersion }),
      ).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      expect(await readFile(path, 'utf8')).toBe('BBB');
      const refreshed = await deps.list.execute(folder);
      const current = deps.versions.file(refreshed.files[0]);
      expect(current).not.toBe(deletionVersion);
      await deps.deleteFile.execute({ ...target, deletionVersion: current });
      await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('проверяет раздел карточки до удаления папки и файла и сохраняет возможность отката на диске', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-form-remove-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), '');
      const source = join(root, 'test.txt');
      await writeFile(source, 'CRM');
      const deps = dependencies(new MountedDocumentShare(root));
      const request = { shipmentId: '42', draftToken: null, folderId: null, actor };
      const { folders } = await deps.upload.execute({
        ...request,
        files: [{ path: source, originalName: 'Акты/Документ.txt', mimeType: 'text/plain', size: 3 }],
      });
      const { files } = await deps.list.execute({ ...request, folderId: folders[0].id });
      const path = join(root, 'Поставки', '42', 'Акты', 'Документ.txt');
      const pending: SharedEntryChange[] = [];
      const form = {
        collection: 'shipments' as const,
        recordId: '43',
        transaction: {},
        recordChange: (entry: SharedEntryChange | null) => {
          if (entry) pending.push(entry);
        },
      };
      const deletion = {
        documentId: files[0].id,
        draftToken: null,
        actor,
        deletionVersion: deps.versions.file(files[0]),
      };
      const modified = (await stat(path)).mtime.getTime();
      await expect(deps.deleteFile.execute(deletion, form)).rejects.toMatchObject({ code: 'CROSS_SCOPE_FOLDER' });
      await expect(
        deps.deleteFolder.execute({ folderId: folders[0].id, draftToken: null, actor }, form),
      ).rejects.toMatchObject({ code: 'CROSS_SCOPE_FOLDER' });
      expect(pending).toHaveLength(0);
      expect(await readFile(path, 'utf8')).toBe('CRM');
      await deps.deleteFile.execute(deletion, { ...form, recordId: '42' });
      expect(pending).toHaveLength(1);
      await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
      await pending[0].rollback();
      expect((await stat(path)).mtime.getTime()).toBe(modified);
      expect(await readFile(path, 'utf8')).toBe('CRM');
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('возвращает исходную папку, если в отменённой форме её заменили одноимённой папкой', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-form-replace-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), '');
      const source = join(root, 'test.txt');
      await writeFile(source, 'old');
      const deps = dependencies(new MountedDocumentShare(root));
      const owner = { shipmentId: '42', draftToken: null, folderId: null, actor };
      const file = { path: source, originalName: 'Акты/Документ.txt', mimeType: 'text/plain', size: 3 };
      const { folders } = await deps.upload.execute({ ...owner, files: [file] });
      const folder = { folderId: folders[0].id, draftToken: null, actor };
      const { deletionVersion } = await deps.summary.execute(folder);
      const transaction = {};
      const logger = { error: vi.fn(), warn: vi.fn() };
      const changes = new FormDocumentChanges(
        { claim: vi.fn(), watch: async () => ({ transactionId: '23', readStatus: async () => 'aborted' }) },
        logger,
      );
      await changes.watch(transaction);
      await deps.deleteFolder.execute(
        { ...folder, deletionVersion },
        { collection: 'shipments', recordId: '42', transaction, recordChange: changes.recordChange },
      );
      await writeFile(source, 'new');
      await deps.upload.execute(
        { ...owner, emptyFolders: ['Акты/Новая'], files: [file] },
        { transaction, onRollback: changes.onRollback },
      );
      const parent = join(root, 'Поставки', '42');
      const original = join(parent, 'Акты', 'Документ.txt');
      expect(await readFile(original, 'utf8')).toBe('new');
      await changes.finish();
      expect(await readFile(original, 'utf8')).toBe('old');
      expect(await readdir(parent)).toEqual(['Акты']);
      expect(await readdir(join(parent, 'Акты'))).toEqual(['Документ.txt']);
      expect(logger.error).not.toHaveBeenCalled();
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('ограничивает удаление из формы компании учредительными документами этой компании', async () => {
    const deps = dependencies();
    const owner = {
      shipmentId: null,
      companyId: '10',
      companyArea: 'company' as const,
      draftToken: null,
      folderId: null,
      actor,
    };
    const { files } = await deps.upload.execute({
      ...owner,
      files: ['Прочие/Счёт.pdf', 'По запросу/Учредительные документы/Устав.pdf'].map((originalName) => ({
        originalName,
        path: 'path',
        mimeType: 'application/pdf',
        size: 1,
      })),
    });
    const form = { collection: 'our_companies' as const, recordId: '10', transaction: {}, recordChange: vi.fn() };
    const remove = async (documentId: string) => {
      const file = await deps.scopeService.requireDocument(documentId);
      return deps.deleteFile.execute(
        { documentId, draftToken: null, actor, deletionVersion: deps.versions.file(file) },
        form,
      );
    };
    await expect(remove(files[0].id)).rejects.toMatchObject({ code: 'CROSS_SCOPE_FOLDER' });
    await remove(files[1].id);
    expect(deps.storedKeys.size).toBe(1);
  });

  it.each([
    { owner: { shipmentId: '42' }, directory: 'Поставки' },
    { owner: { runId: '42' }, directory: 'Рейсы' },
  ])(
    'подтверждённое удаление папки $directory проверяет состав, поддерживает откат и сохраняет соседние файлы',
    async ({ owner, directory }) => {
      const root = await mkdtemp(join(tmpdir(), 'crm-delete-owner-'));
      try {
        await writeFile(join(root, '.crm-smb-share'), '');
        const source = join(root, 'upload.txt');
        await writeFile(source, 'CRM');
        const share = new MountedDocumentShare(root);
        const deps = dependencies(share);
        const names = ['Первый.txt', 'Акты/Архив/Второй.txt'];
        await deps.upload.execute({
          shipmentId: null,
          ...owner,
          draftToken: null,
          folderId: null,
          actor,
          files: names.map((originalName) => ({ path: source, originalName, mimeType: 'text/plain', size: 3 })),
        });
        const other = [directory, '43', 'Сосед.txt'];
        await share.store(other, source);
        await share.store(['Карго', '42', 'Заказ.txt'], source);
        const path = join(root, directory, '42');
        const pending: (() => Promise<SharedEntryChange | null>)[] = [];
        await deps.cleanup.execute({
          ...owner,
          transaction: {},
          deferWorkspaceRemoval: (prepare) => pending.push(prepare),
        });
        expect(pending).toHaveLength(1);
        expect(await readFile(join(path, names[0]), 'utf8')).toBe('CRM');
        const extra = join(path, 'Акты', 'Неизвестный.txt');
        await writeFile(extra, 'extra');
        await expect(pending[0]()).rejects.toMatchObject({ code: 'DOCUMENT_NAME_CONFLICT' });
        expect(await readFile(extra, 'utf8')).toBe('extra');
        await rm(extra);
        const staged = await pending[0]();
        await expect(readdir(path)).rejects.toMatchObject({ code: 'ENOENT' });
        await staged?.rollback();
        for (const name of names) expect(await readFile(join(path, name), 'utf8')).toBe('CRM');
        const confirmed = await pending[0]();
        await confirmed?.commit();
        expect(await readdir(join(root, directory))).toEqual(['43']);
        expect(await readFile(join(root, ...other), 'utf8')).toBe('CRM');
        expect(await readFile(join(root, 'Карго', '42', 'Заказ.txt'), 'utf8')).toBe('CRM');
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    },
  );

  it('для архива проверяет просмотр и скачивание без запроса прав на изменение', async () => {
    const deps = dependencies();
    const result = await deps.list.execute(
      { shipmentId: '10', folderId: null, draftToken: null, actor },
      false,
      'archive',
    );
    expect(deps.assertAccess.mock.calls.map((args: readonly unknown[]) => args[1])).toEqual(['read', 'download']);
    expect(result.permissions).toMatchObject({
      canRead: true,
      canDownload: true,
      canDelete: false,
      canWrite: false,
      canRename: false,
    });
  });

  it('привязывает ссылку к файлу SMB до первой сверки и замечает подмену при открытии', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-file-link-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), 'test');
      const share = new MountedDocumentShare(root);
      const deps = dependencies(share);
      const metadata = { open: vi.fn() };
      const links = new DocumentLinks(deps.scopeService, deps.download, metadata, metadata, vi.fn(), (value) =>
        createHash('sha256').update(value).digest('hex'),
      );
      const request = { shipmentId: '42', folderId: null, draftToken: null, actor };
      const file = { path: join(root, 'source'), originalName: 'Акт.txt', size: 3, mimeType: 'text/plain' };
      await writeFile(file.path, 'abc');
      const {
        files: [uploaded],
      } = await deps.upload.execute({ ...request, files: [file] });
      const key = { kind: 'document' as const, fileId: uploaded.id, ownerId: uploaded.id };
      const path = join(root, 'Поставки', '42', file.originalName);
      const timestamp = new Date('2025-01-01T10:00:00Z');
      await utimes(path, timestamp, timestamp);
      const originalOpen = share.open.bind(share);
      const open = vi.spyOn(share, 'open');
      const version = (await links.describe(key, actor))?.fingerprint;
      if (!version) throw new Error('Нет ссылки на загруженный файл.');
      expect(open).not.toHaveBeenCalled();
      const result = await links.download(key, actor, version);
      if (!(result?.content instanceof Readable)) throw new Error('Нет содержимого документа.');
      const chunks: Buffer[] = [];
      for await (const chunk of result.content) chunks.push(chunk);
      expect(Buffer.concat(chunks).toString()).toBe('abc');
      await deps.list.execute(request);
      expect((await links.describe(key, actor))?.fingerprint).toBe(version);

      await writeFile(file.path, 'xyz');
      await utimes(file.path, timestamp, timestamp);
      open.mockImplementationOnce(async (...args) => {
        await rename(file.path, path);
        return originalOpen(...args);
      });
      await expect(links.download(key, actor, version)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
      await expect(links.download(key, actor, version)).resolves.toBeUndefined();
      await rename(path, file.path);
      await expect(links.describe(key, actor)).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('обновляет свойства диска без изменения байтов и времени версии на SMB, отклоняет устаревшие правки', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-file-properties-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), 'test');
      const deps = dependencies(new MountedDocumentShare(root));
      const request = {
        companyId: '10',
        companyArea: 'company' as const,
        shipmentId: null,
        folderId: null,
        draftToken: null,
        actor,
      };
      const file = { path: join(root, 'source'), originalName: 'Акт.txt', size: 3, mimeType: 'text/plain' };
      await writeFile(file.path, 'abc');
      await deps.upload.execute({ ...request, files: [file] });
      const read = async () => (await deps.list.execute(request)).files[0];
      const original = await read();
      if (!original.updatedAt) throw new Error('В загруженном документе отсутствует дата изменения.');
      const modified = '2026-12-17T01:55:00.000Z';
      await deps.upload.updateSharedProperties(original, { attributes: 32, modified }, actor);
      await deps.upload.updateSharedProperties(original, { created: modified, attributes: null }, actor);
      const current = await read();
      expect(current.fileProperties).toEqual({
        modified,
        created: modified,
        contentModifiedAt: new Date(original.updatedAt).getTime(),
      });
      expect(current.updatedAt).toEqual(original.updatedAt);
      const path = join(root, 'Компании', '10', 'Файлы', file.originalName);
      expect(await readFile(path, 'utf8')).toBe('abc');
      await writeFile(path, 'Другая версия');
      await read();
      await expect(deps.upload.updateSharedProperties(original, { attributes: 2 }, actor)).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      expect(deps.repository.updateFileProperties).toHaveBeenCalledTimes(2);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('сохраняет разделы компании и восстанавливает пропавшее дерево с теми же ID по подтверждённой копии', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-recovery-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), 'marker');
      const share = new MountedDocumentShare(root);
      const deps = dependencies(share);
      const request = {
        companyId: '10',
        companyArea: 'company' as const,
        shipmentId: null,
        folderId: null,
        draftToken: null,
        actor,
      };
      const file = { path: join(root, 'copy'), originalName: 'Акт.txt', size: 3, mimeType: 'text/plain' };
      await writeFile(file.path, 'CRM');
      const {
        files: [document],
        folders: [folder],
      } = await deps.upload.execute({ ...request, files: [{ ...file, originalName: 'По запросу/Акт.txt' }] });
      const { id } = document;
      const base = join(root, 'Компании', '10');
      const path = join(base, 'Файлы', 'По запросу', file.originalName);
      await rename(base, join(root, 'moved'));
      const partial = await deps.list.execute(request, true);
      expect(partial).toMatchObject({
        storageIssue: 'missingFolder',
        folders: [{ id: folder.id }],
        permissions: { canWrite: false, canDelete: false },
      });
      const inside = await deps.list.execute({ ...request, folderId: folder.id }, true);
      expect(inside.unavailableFiles).toEqual([{ id, title: file.originalName, reason: 'missingFolder' }]);
      const integrity = deps.integrity(share);
      const {
        issues: [issue],
      } = await integrity.scan(actor);
      expect(issue).toMatchObject({ id, reason: 'missingFolder', folders: ['Файлы', 'По запросу'] });
      if (!issue.version) throw new Error('Нет версии записи');
      await expect(readdir(base)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(deps.deleteFile.execute({ documentId: id, draftToken: null, actor })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      const user = { ...actor, isRoot: false };
      await expect(integrity.scan(user)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
      await expect(integrity.repair(user, id, issue.version, { kind: 'forget' })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_DENIED',
      });
      await expect(
        integrity.repair(actor, id, issue.version, { kind: 'restore', file: { ...file, size: 9 } }),
      ).rejects.toMatchObject({ code: 'INVALID_UPLOAD' });
      vi.mocked(deps.repository.updateDocumentMetadata).mockRejectedValueOnce(new Error('Откат'));
      await expect(integrity.repair(actor, id, issue.version, { kind: 'restore', file })).rejects.toThrow('Откат');
      await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
      const {
        issues: [missing],
      } = await integrity.scan(actor, undefined, id);
      expect(missing.reason).toBe('missingFile');
      if (!missing.version) throw new Error('Нет версии записи');
      await expect(integrity.repair(actor, id, issue.version, { kind: 'forget' })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      await integrity.repair(actor, id, missing.version, { kind: 'restore', file });
      expect(await readFile(path, 'utf8')).toBe('CRM');
      expect((await deps.list.execute({ ...request, folderId: folder.id })).files).toMatchObject([
        { id, folderId: folder.id },
      ]);
      await expect(integrity.repair(actor, id, missing.version, { kind: 'forget' })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      expect(await deps.repository.findDocumentById(id)).toBeTruthy();
      expect(deps.journal.record).toHaveBeenCalledWith(
        'company:10',
        actor.userId,
        [expect.objectContaining({ kind: 'restored', targetId: id })],
        expect.anything(),
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('различает отказ SMB, отключение ресурса и отсутствие файла, удаляет только подтверждённую запись', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-check-'));
    try {
      const marker = join(root, '.crm-smb-share');
      await writeFile(marker, 'ok');
      const share = new MountedDocumentShare(root);
      const deps = dependencies(share);
      const request = { shipmentId: '42', folderId: null, draftToken: null, actor };
      const source = join(root, 'copy');
      await writeFile(source, 'CRM');
      const {
        files: [{ id }],
        folders: [folder],
      } = await deps.upload.execute({
        ...request,
        files: [{ path: source, originalName: 'Акты/Копия.txt', size: 3, mimeType: 'text/plain' }],
      });
      const integrity = deps.integrity(share);
      const path = join(root, 'Поставки', '42', 'Акты', 'Копия.txt');
      await rename(path, join(root, 'moved.txt'));
      const {
        issues: [missing],
      } = await integrity.scan(actor);
      if (!missing.version) throw new Error('Нет версии записи');
      await expect(deps.deleteFolder.execute({ folderId: folder.id, draftToken: null, actor })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      vi.spyOn(share, 'inspect').mockRejectedValueOnce(
        new ProcessDocumentsError('DOCUMENT_SHARE_ACCESS_DENIED', 'Отказано'),
      );
      expect((await integrity.scan(actor)).issues).toMatchObject([{ reason: 'denied' }]);
      await rename(marker, join(root, 'marker'));
      expect((await integrity.scan(actor)).issues).toMatchObject([{ reason: 'offline' }]);
      await expect(integrity.repair(actor, id, missing.version, { kind: 'forget' })).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      expect(await deps.repository.findDocumentById(id)).toBeTruthy();
      await writeFile(marker, 'ok');
      await integrity.repair(actor, id, missing.version, { kind: 'forget' });
      expect(await deps.repository.findDocumentById(id)).toBeNull();
      expect(await deps.repository.findFolderById(folder.id)).toBeTruthy();
      expect(await readFile(join(root, 'moved.txt'), 'utf8')).toBe('CRM');
      await expect(integrity.repair(actor, id, missing.version, { kind: 'forget' })).rejects.toMatchObject({
        code: 'DOCUMENT_NOT_FOUND',
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('заменяет содержимое для сетевого диска с сохранением ID, проверкой версии и откатом при ошибке БД', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-drive-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), 'test');
      const deps = dependencies(new MountedDocumentShare(root));
      const request = {
        companyId: '10',
        companyArea: 'company' as const,
        shipmentId: null,
        folderId: null,
        draftToken: null,
        actor,
      };
      const file = { path: join(root, 'source'), originalName: 'Акт.txt', size: 3, mimeType: 'text/plain' };
      await writeFile(file.path, 'old');
      const result = await deps.upload.execute({ ...request, files: [file], exactNames: true });
      await expect(deps.upload.execute({ ...request, files: [file], exactNames: true })).rejects.toMatchObject({
        code: 'DOCUMENT_NAME_CONFLICT',
      });
      const path = join(root, 'Компании', '10', 'Файлы', file.originalName);
      const read = async () => (await deps.list.execute(request)).files[0];
      const original = await read();
      await writeFile(file.path, 'new');
      vi.mocked(deps.repository.updateDocumentMetadata).mockRejectedValueOnce(new Error('Ошибка БД'));
      await expect(deps.upload.replaceShared(original, file, actor)).rejects.toThrow('Ошибка БД');
      expect(await readFile(path, 'utf8')).toBe('old');
      await deps.upload.replaceShared(await read(), file, actor);
      expect(await readFile(path, 'utf8')).toBe('new');
      const updated = await read();
      expect(updated.id).toBe(result.files[0].id);
      await writeFile(path, 'изменён из Проводника');
      await expect(deps.upload.replaceShared(updated, file, actor)).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_CONFLICT',
      });
      expect(await readFile(path, 'utf8')).toBe('изменён из Проводника');
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('не удаляет документ, который успели привязать к поставке перед блокировкой черновика', async () => {
    const deps = dependencies();
    const draftToken = 'draft-1';
    const {
      files: [file],
    } = await deps.upload.execute({
      shipmentId: null,
      folderId: null,
      draftToken,
      actor,
      files: [{ path: '/tmp/act.pdf', originalName: 'Акт.pdf', mimeType: 'application/pdf', size: 10 }],
    });
    const attach = new AttachDraftDocumentsToProcess(deps.repository);
    vi.spyOn(deps.repository, 'lockDocumentScope').mockImplementationOnce(async () => {
      await attach.execute({ draftToken, shipmentId: '42', actorId: actor.userId, isRoot: true });
    });
    const remove = () => deps.deleteFile.execute({ documentId: file.id, draftToken, actor });
    await expect(remove()).rejects.toMatchObject({ code: 'CROSS_SCOPE_FOLDER' });
    await expect(remove()).rejects.toMatchObject({ code: 'DRAFT_ACCESS_DENIED' });
    expect(await deps.repository.findDocumentById(file.id)).toMatchObject({ shipmentId: '42', draftToken: null });
    expect([...deps.storedKeys]).toEqual([file.storageKey]);
  });

  it('отклоняет запросы старой формы к опубликованным файлам и папкам', async () => {
    const deps = dependencies();
    const draftToken = 'shipment-draft-12345';
    const {
      files: [file],
      folders: [folder],
    } = await deps.upload.execute({
      shipmentId: null,
      folderId: null,
      draftToken,
      actor,
      files: [{ path: '/tmp/act.pdf', originalName: 'Акты/Акт.pdf', mimeType: 'application/pdf', size: 10 }],
    });
    const rename = { kind: 'file' as const, id: file.id, title: 'Черновой', actor, draftToken };
    await deps.rename.execute(rename);
    await new AttachDraftDocumentsToProcess(deps.repository).execute({
      draftToken,
      shipmentId: '42',
      actorId: actor.userId,
      isRoot: true,
    });
    const denied = { code: 'DRAFT_ACCESS_DENIED' };
    const target = { actor, draftToken, folderId: folder.id };
    await expect(deps.rename.execute({ ...rename, title: 'Другой' })).rejects.toMatchObject(denied);
    await expect(deps.rename.execute({ ...rename, kind: 'folder', id: folder.id })).rejects.toMatchObject(denied);
    await expect(deps.summary.execute(target)).rejects.toMatchObject(denied);
    await expect(deps.deleteFolder.execute(target)).rejects.toMatchObject(denied);
    await expect(deps.download.execute({ documentId: file.id, draftToken, actor })).rejects.toMatchObject(denied);
    await expect(deps.list.execute({ ...target, shipmentId: '42' })).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SCOPE',
    });
    expect((await deps.repository.findFolderById(folder.id))?.title).toBe('Акты');
    expect((await deps.repository.findDocumentById(file.id))?.title).toBe('Черновой.pdf');
    await deps.rename.execute({ ...rename, draftToken: null, title: 'Подписанный' });
    expect((await deps.repository.findDocumentById(file.id))?.title).toBe('Подписанный.pdf');
  });

  it('сохраняет путь и ID файла при пропаже дерева папок на SMB и при отключении SMB', async () => {
    const root = await mkdtemp(join(tmpdir(), 'crm-files-test-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), '');
      const source = join(root, 'upload.txt');
      await writeFile(source, 'CRM');
      const deps = dependencies(new MountedDocumentShare(root));
      const input = { shipmentId: '42', draftToken: null, folderId: null, actor };
      const {
        files: [file],
        folders: [parent, child],
      } = await deps.upload.execute({
        ...input,
        files: [{ path: source, originalName: 'Акты/Архив/Первый.txt', mimeType: 'text/plain', size: 3 }],
      });
      const change = { kind: 'folder' as const, id: parent.id, title: 'Другое', actor, draftToken: null };
      const offline = new RenameProcessDocumentEntry(deps.repository, deps.scopeService);
      const path = join(root, 'Поставки', '42', 'Акты');
      const moved = join(root, 'Временно');
      await rename(path, moved);
      const inside = { ...input, folderId: child.id };
      const unavailable = { code: 'DOCUMENT_SHARE_UNAVAILABLE' };
      await expect(deps.list.execute(inside)).rejects.toMatchObject(unavailable);
      expect((await deps.list.execute(input)).folders).toMatchObject([{ id: parent.id }]);
      await expect(readdir(path)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(deps.list.execute({ ...input, folderId: parent.id })).rejects.toMatchObject(unavailable);
      await expect(deps.list.execute(inside)).rejects.toMatchObject(unavailable);
      await expect(
        deps.upload.execute({
          ...inside,
          files: [{ path: source, originalName: 'Новый.txt', mimeType: 'text/plain', size: 3 }],
        }),
      ).rejects.toMatchObject(unavailable);
      await expect(deps.rename.execute(change)).rejects.toMatchObject(unavailable);
      await expect(offline.execute(change)).rejects.toMatchObject(unavailable);
      await expect(deps.deleteFolder.execute({ folderId: parent.id, actor, draftToken: null })).rejects.toMatchObject(
        unavailable,
      );
      await expect(readdir(path)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await deps.repository.findFolderById(parent.id)).toMatchObject({ title: 'Акты' });
      await rename(moved, path);
      expect((await deps.list.execute(inside)).files).toMatchObject([{ id: file.id }]);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('сохраняет метаданные заменённого файла для поиска и предпросмотра без повторной записи', async () => {
    const entry = { title: 'Акт.docx', size: 300, mimeType: 'application/octet-stream', updatedAt: new Date(5000) };
    const deps = dependencies({
      list: async () => ({ exists: true, files: [entry], present: [entry.title] }),
      store: vi.fn(),
      ensureFolder: vi.fn(),
      open: vi.fn(),
      fileVersion: vi.fn(),
      rename: vi.fn(),
      folderVersion: vi.fn(),
      remove: vi.fn(),
    });
    await deps.createDocument({
      id: 'existing-id',
      scope: { mode: 'shipment', shipmentId: '42' },
      folderId: null,
      storageKey: 'smb:existing-id',
      title: 'АКТ.docx',
      originalFilename: 'АКТ.docx',
      fileSize: 30 * 1024 * 1024,
      mimeType: 'text/plain',
      actorId: actor.userId,
    });
    const request = { shipmentId: '42', draftToken: null, folderId: null, actor };
    const listing = await deps.list.execute(request);
    expect(listing.files[0].updatedByName).toBe('');
    expect(deps.repository.updateDocumentMetadata).toHaveBeenCalledWith(
      'existing-id',
      expect.anything(),
      expect.anything(),
      null,
    );
    expect(await deps.repository.findDocumentById('existing-id')).toMatchObject({
      fileSize: entry.size,
      mimeType: entry.mimeType,
      title: entry.title,
      updatedAt: entry.updatedAt,
    });
    await deps.list.execute(request);
    expect(deps.repository.updateDocumentMetadata).toHaveBeenCalledOnce();
  });

  it('показывает в поставке файлы из SMB и читает их текущую версию', async () => {
    const snapshot: SharedDocumentFile[] = [];
    const store = vi.fn(async (path: readonly string[]) => {
      snapshot.push({ title: path[path.length - 1], size: 2, updatedAt: new Date(), mimeType: 'text/plain' });
      return async () => {
        snapshot.pop();
      };
    });
    const ensureFolder = vi.fn(async () => true);
    const open = vi.fn(async () => ({ content: 'new body', size: 8 }));
    const share = {
      list: vi.fn(async () => ({ exists: true, files: [...snapshot], present: snapshot.map(({ title }) => title) })),
      store,
      ensureFolder,
      open,
      fileVersion: vi.fn(),
      rename: vi.fn(),
      folderVersion: vi.fn(),
      remove: vi.fn(),
    };
    const deps = dependencies(share);
    const input = { shipmentId: '42', draftToken: null, folderId: null, actor };
    const { files, folders } = await deps.upload.execute({
      ...input,
      files: [{ path: '/tmp/upload.txt', originalName: 'Акты/Первый.txt', mimeType: 'text/plain', size: 2 }],
    });
    expect(store).toHaveBeenCalledWith(
      ['Поставки', '42', 'Акты', 'Первый.txt'],
      '/tmp/upload.txt',
      expect.any(Function),
    );
    expect(ensureFolder).toHaveBeenCalledWith(['Поставки', '42', 'Акты'], expect.any(Function), expect.any(Function));
    expect(deps.storedKeys.size).toBe(0);
    snapshot.push({ title: 'Второй.txt', size: 5, updatedAt: new Date(), mimeType: 'text/plain' });
    const listed = await deps.list.execute({ ...input, folderId: folders[0].id });
    expect(listed.files.map(({ title }) => title)).toEqual(['Первый.txt', 'Второй.txt']);
    expect(listed.permissions).toMatchObject({ canWrite: true, canDelete: true, canRename: true });
    expect((await deps.list.execute({ ...input, folderId: folders[0].id })).files.map(({ id }) => id)).toEqual(
      listed.files.map(({ id }) => id),
    );
    expect(await deps.download.execute({ documentId: files[0].id, draftToken: null, actor })).toMatchObject({
      size: 8,
    });
    expect(open).toHaveBeenCalledWith(['Поставки', '42', 'Акты', 'Первый.txt']);
    const removed = snapshot.shift();
    if (!removed) throw new Error('Нет файла для проверки');
    const afterRemoval = await deps.list.execute({ ...input, folderId: folders[0].id });
    expect(afterRemoval.files.map(({ title }) => title)).toEqual(['Второй.txt']);
    expect(afterRemoval.unavailableFiles).toEqual([{ id: files[0].id, title: 'Первый.txt', reason: 'missingFile' }]);
    expect(await deps.repository.findDocumentById(files[0].id)).toBeTruthy();
    snapshot.unshift(removed);
    const returned = await deps.list.execute({ ...input, folderId: folders[0].id });
    expect(returned.files[0].id).toBe(files[0].id);
    expect(returned.unavailableFiles).toBeUndefined();

    share.list.mockClear();
    deps.assertAccess.mockRejectedValueOnce(new ProcessDocumentsError('SHIPMENT_ACCESS_DENIED', 'Нет доступа'));
    await expect(deps.list.execute(input)).rejects.toMatchObject({ code: 'SHIPMENT_ACCESS_DENIED' });
    expect(share.list).not.toHaveBeenCalled();

    await deps.upload.execute({
      ...input,
      shipmentId: null,
      draftToken: 'unsaved-shipment-draft',
      files: [{ path: '/tmp/upload.txt', originalName: 'Другой.txt', mimeType: 'text/plain', size: 2 }],
    });
    expect(deps.storedKeys.size).toBe(1);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it('копирует прежний документ машины и сохраняет его ID после переключения на SMB', async () => {
    const entry = { title: 'Акт.txt', size: 4, mimeType: 'text/plain', updatedAt: new Date() };
    const snapshot: SharedDocumentFile[] = [];
    const open = vi.fn(async () => ({ content: 'edited', size: 6 }));
    const importDocument = vi.fn(async (_path: readonly string[], _document: ProcessDocumentRecord) => {
      snapshot.push(entry);
      return async () => undefined;
    });
    const deps = dependencies(
      {
        list: async (folder) => {
          const files = folder[1] === '12' ? [...snapshot] : [];
          return { exists: true, files, present: files.map(({ title }) => title) };
        },
        store: vi.fn(),
        ensureFolder: vi.fn(),
        open,
        fileVersion: vi.fn(),
        rename: vi.fn(),
        folderVersion: vi.fn(),
        remove: vi.fn(),
      },
      importDocument,
    );
    const scope = { mode: 'run', runId: '12' } as const;
    await deps.createDocument({
      ...entry,
      originalFilename: entry.title,
      fileSize: entry.size,
      id: 'existing-id',
      scope,
      folderId: null,
      storageKey: 'runs/12/original.txt',
      actorId: actor.userId,
    });
    expect(await deps.download.execute({ documentId: 'existing-id', draftToken: null, actor })).toMatchObject({
      content: 'edited',
      size: 6,
    });
    expect(importDocument).toHaveBeenCalledWith(
      ['Рейсы', '12', entry.title],
      expect.objectContaining({ storageKey: 'runs/12/original.txt' }),
    );
    const request = { runId: '12', shipmentId: null, draftToken: null, folderId: null, actor };
    expect((await deps.list.execute(request)).files).toMatchObject([
      { id: 'existing-id', storageKey: 'smb:existing-id' },
    ]);
    expect(importDocument).toHaveBeenCalledTimes(1);
    expect((await deps.list.execute({ ...request, runId: '13' })).files).toEqual([]);
  });

  it.each([
    [{ shipmentId: '42' }, ['Поставки', '42']],
    [{ runId: '12' }, ['Рейсы', '12']],
    [{ cargoOrderId: '8' }, ['Карго', '8']],
    [{ companyId: '10', companyArea: 'company' as const }, ['Компании', '10', 'Файлы']],
    [{ companyId: '10', companyArea: 'permits' as const }, ['Компании', '10', 'Разрешительные документы']],
    [
      { companyId: '10', companyArea: 'contract:7' as const },
      ['Компании', '10', 'Договоры', '7', 'Дополнительные соглашения'],
    ],
  ])('делит одни файлы с Проводником для %j', async (owner, segments) => {
    const root = await mkdtemp(join(tmpdir(), 'crm-files-test-'));
    try {
      await writeFile(join(root, '.crm-smb-share'), '');
      const upload = join(root, 'upload.txt');
      await writeFile(upload, 'CRM');
      const deps = dependencies(new MountedDocumentShare(root));
      const request = { shipmentId: null, draftToken: null, folderId: null, actor, ...owner };
      const { files, folders } = await deps.upload.execute({
        ...request,
        files: [{ path: upload, originalName: 'Акты/Первый.txt', mimeType: 'text/plain', size: 3 }],
      });
      const folder = join(root, ...segments, 'Акты');
      expect(await readFile(join(folder, 'Первый.txt'), 'utf8')).toBe('CRM');
      await writeFile(join(folder, 'Первый.txt'), 'Проводник');
      await writeFile(join(folder, 'Второй.txt'), 'Новый');
      const list = await deps.list.execute({ ...request, folderId: folders[0].id });
      expect(list.files.map(({ title }) => title)).toEqual(expect.arrayContaining(['Первый.txt', 'Второй.txt']));

      const file = await deps.download.execute({ documentId: files[0].id, draftToken: null, actor });
      const bytes: Buffer[] = [];
      for await (const chunk of file.content as AsyncIterable<Buffer>) bytes.push(chunk);
      expect(Buffer.concat(bytes).toString()).toBe('Проводник');
      const rename = { kind: 'file' as const, id: files[0].id, title: 'Акт', draftToken: null, actor };
      vi.spyOn(deps.repository, 'renameEntry').mockRejectedValueOnce(new Error('База недоступна'));
      await expect(deps.rename.execute(rename)).rejects.toThrow('База недоступна');
      expect(await readFile(join(folder, 'Первый.txt'), 'utf8')).toBe('Проводник');
      await expect(readFile(join(folder, 'Акт.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
      await deps.rename.execute(rename);
      expect(await readFile(join(folder, 'Акт.txt'), 'utf8')).toBe('Проводник');
      await expect(readFile(join(folder, 'Первый.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
      await deps.deleteFile.execute({ documentId: files[0].id, draftToken: null, actor });
      await expect(readFile(join(folder, 'Акт.txt'))).rejects.toMatchObject({ code: 'ENOENT' });

      await deps.rename.execute({ kind: 'folder', id: folders[0].id, title: 'Проверка', draftToken: null, actor });
      const renamed = join(root, ...segments, 'Проверка');
      expect(await readFile(join(renamed, 'Второй.txt'), 'utf8')).toBe('Новый');
      await deps.deleteFolder.execute({ folderId: folders[0].id, draftToken: null, actor });
      await expect(readFile(join(renamed, 'Второй.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(deps.storedKeys.size).toBe(0);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('использует готовую папку отдела, если её перетащили при создании поставки', async () => {
    const deps = dependencies();
    const shipmentId = '1043';
    await deps.folderService.ensureShipmentDepartmentFolders(shipmentId, actor.userId);
    const folders = await deps.repository.listFolders({ mode: 'shipment', shipmentId }, null);
    const cargo = folders.find(({ title }) => title === 'Карго');
    expect(cargo).toBeDefined();
    const result = await deps.upload.execute({
      shipmentId,
      draftToken: null,
      folderId: null,
      actor: { ...actor, creatingOwner: { resource: 'shipments', recordId: shipmentId } },
      files: [{ path: '/tmp/act.pdf', originalName: 'Карго/Акт.pdf', mimeType: 'application/pdf', size: 10 }],
    });
    expect(result.folders).toEqual([]);
    expect(result.files).toMatchObject([{ title: 'Акт.pdf', folderId: cargo?.id }]);
  });
  it('сохраняет пустые папки и файлы перетаскивания в общей структуре', async () => {
    const deps = dependencies();
    const input = {
      shipmentId: 'shipment-1',
      draftToken: null,
      folderId: null,
      actor,
      files: [{ path: '/tmp/act.pdf', originalName: 'Сканы/Акт.pdf', mimeType: 'application/pdf', size: 10 }],
    };
    await expect(deps.upload.execute({ ...input, emptyFolders: ['Сканы/../Архив'] })).rejects.toMatchObject({
      code: 'INVALID_UPLOAD',
    });
    expect(deps.storedKeys.size).toBe(0);
    const result = await deps.upload.execute({ ...input, emptyFolders: ['Сканы/Архив'] });
    const [scans, archive] = result.folders;
    expect(scans).toMatchObject({ title: 'Сканы', parentFolderId: null });
    expect(archive).toMatchObject({ title: 'Архив', parentFolderId: scans.id });
    expect(result.files).toMatchObject([{ title: 'Акт.pdf', folderId: scans.id }]);
  });
  it.each([
    { shipmentId: 'shipment-1', draftToken: null, expectedKey: 'shipments/shipment-1/generated-invoice.pdf' },
    { shipmentId: null, draftToken: 'draft-1', expectedKey: 'shipments/drafts/draft-1/generated-invoice.pdf' },
  ])('cleans uploaded and orphan objects without crossing the $expectedKey namespace', async (scope) => {
    const deps = dependencies();
    const result = await deps.upload.execute({
      shipmentId: scope.shipmentId,
      draftToken: scope.draftToken,
      folderId: null,
      files: [{ path: '/tmp/invoice.pdf', originalName: 'invoice.pdf', mimeType: 'application/pdf', size: 10 }],
      actor,
    });

    expect(result.files[0].storageKey).toBe(scope.expectedKey);
    expect([...deps.storedKeys]).toEqual([scope.expectedKey]);
    if (scope.draftToken) {
      await new AttachDraftDocumentsToProcess(deps.repository).execute({
        draftToken: scope.draftToken,
        shipmentId: 'shipment-1',
        actorId: actor.userId,
        isRoot: actor.isRoot,
      });
      expect(result.files[0].storageKey).toBe(scope.expectedKey);
    }
    deps.storedKeys.add('shipments/shipment-1/orphan.pdf');
    deps.storedKeys.add('shipments/shipment-10/other.pdf');
    deps.storedKeys.add('shipments/drafts/draft-10/other.pdf');

    await deps.cleanup.execute({ shipmentId: 'shipment-1' });

    expect([...deps.storedKeys]).toEqual(['shipments/shipment-10/other.pdf', 'shipments/drafts/draft-10/other.pdf']);
  });

  it('removes an uploaded object when its database record cannot be created', async () => {
    const deps = dependencies();
    const failure = new Error('The database rejected the document');
    deps.createDocument.mockRejectedValueOnce(failure);

    await expect(
      deps.upload.execute({
        shipmentId: null,
        draftToken: 'draft-1',
        folderId: null,
        files: [{ path: '/tmp/invoice.pdf', originalName: 'invoice.pdf', mimeType: 'application/pdf', size: 10 }],
        actor,
      }),
    ).rejects.toThrow(failure);

    expect([...deps.storedKeys]).toEqual([]);
  });
});
