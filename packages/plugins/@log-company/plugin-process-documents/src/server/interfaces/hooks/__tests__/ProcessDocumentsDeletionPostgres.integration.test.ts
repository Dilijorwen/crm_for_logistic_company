/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { Context, Next } from '@nocobase/actions';
import { Database, type Transaction } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProcessDocumentsHooks } from '../ProcessDocumentsHooks';
import { FormDocumentDraftsController } from '../../http/FormDocumentDraftsController';
import { FORM_DOCUMENT_REMOVALS_HEADER } from '../../../../contracts/processDocuments';
import { NocoBaseFormDocumentReceipts } from '../../../infrastructure/persistence/nocobase/NocoBaseFormDocumentReceipts';
import { NocoBaseProcessDocumentsRepository } from '../../../infrastructure/persistence/nocobase/NocoBaseProcessDocumentsRepository';
import { NocoBaseFolderPatternCatalog } from '../../../infrastructure/nocobase/NocoBaseFolderPatternCatalog';
import { NocoBaseDocumentSectionRules } from '../../../infrastructure/nocobase/NocoBaseDocumentSectionRules';
import sectionRulesCollection from '../../../collections/processDocumentSectionRules';
import { SaveDocumentAccessChanges } from '../../../application/SaveDocumentAccessChanges';
import { ManageDocumentFolderPatterns } from '../../../application/ManageDocumentFolderPatterns';
import { DocumentScopeService } from '../../../application/DocumentScopeService';
import { DocumentDeletionVersions } from '../../../application/DocumentDeletionVersions';
import { GetProcessDocumentFolderDeleteSummary } from '../../../application/GetProcessDocumentFolderDeleteSummary';
import { DeleteProcessDocument } from '../../../application/DeleteProcessDocument';
import { DeleteProcessDocumentFolder } from '../../../application/DeleteProcessDocumentFolder';
import { RenameProcessDocumentEntry } from '../../../application/RenameProcessDocumentEntry';
import { DeleteProcessDocumentsForProcess } from '../../../application/DeleteProcessDocumentsForProcess';
import type { DocumentStorage } from '../../../application/ports/DocumentStorage';
import { sharedDocumentKey, type SharedEntryChange } from '../../../application/ports/DocumentShare';
import { SharedProcessDocuments } from '../../../application/SharedProcessDocuments';
import { MountedDocumentShare } from '../../../infrastructure/storage/MountedDocumentShare';
import { FileDeletionQueue } from '../../../../../../plugin-file-storage/src/server/infrastructure/nocobase/FileDeletionQueue';
import type { FileStorageService } from '../../../../../../plugin-file-storage/src/server/infrastructure/FileStorageService';
import { DeleteWorkspaceShipments } from '../../../../../../plugin-process-governance/src/server/application/logistics/DeleteWorkspaceShipments';
import { NocoBaseWorkspaceDeletion } from '../../../../../../plugin-process-governance/src/server/infrastructure/persistence/nocobase/NocoBaseWorkspaceDeletion';

const run = process.env.PROCESS_DOCUMENTS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(run)('shipment document deletion PostgreSQL transactions', () => {
  const schema = `pd_fixture_${randomUUID().replaceAll('-', '')}`;
  let database: Database;
  let mount: string;
  let share: MountedDocumentShare;
  let shared: SharedProcessDocuments;
  let repository: NocoBaseProcessDocumentsRepository;
  let queue: FileDeletionQueue;
  let storage: DocumentStorage;
  const objects = new Set<string>();
  const currentKey = 'shipments/72001/current.pdf';
  const attachedDraftKey = 'shipments/drafts/test-draft/attached.pdf';
  const orphanKey = 'shipments/72001/orphan.pdf';
  const anotherShipmentKey = 'shipments/720010/other.pdf';

  beforeAll(async () => {
    const name = process.env.DB_DATABASE ?? '';
    if (
      !name.startsWith('process_documents_test_') ||
      !process.env.DB_TEST_PREFIX?.startsWith('process_documents_test')
    ) {
      throw new Error('These tests require an isolated process_documents_test database.');
    }
    database = new Database({
      dialect: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? '5432'),
      username: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: name,
      logging: false,
      schema,
    });
    database.on('afterConnect', async (client: { query(sql: string): Promise<unknown> }) => {
      await client.query(`set search_path to ${schema}`);
    });
    database.collection({
      name: 'shipments',
      fields: [
        { type: 'string', name: 'title' },
        { type: 'string', name: 'shipment_number' },
      ],
    });
    database.collection({
      name: 'transport_runs',
      fields: [{ type: 'string', name: 'registration_number_input' }],
    });
    database.collection({
      name: 'transport_run_shipments',
      fields: [
        { type: 'bigInt', name: 'transport_run_id' },
        { type: 'bigInt', name: 'shipment_id' },
      ],
    });
    database.collection(sectionRulesCollection);
    await database.sync();
    const [identity] = await database.sequelize.query('select current_database() as name, current_schema() as schema');
    expect(identity).toEqual([{ name, schema }]);
    // Owner FKs match the production migrations: PostgreSQL deletes children before afterDestroy.
    await database.sequelize.query(`
      create table users (id bigint primary key, nickname text, username text);
      create table process_document_folders (
        id bigint primary key, title text not null,
        shipment_id bigint references shipments(id) on delete cascade,
        draft_token text, company_id bigint, company_area text, transport_run_id bigint, cargo_order_id bigint,
        parent_folder_id bigint, access_grants jsonb,
        "createdAt" timestamptz, "updatedAt" timestamptz, "createdById" bigint, "updatedById" bigint
      );
      create table process_documents (
        id bigint primary key, title text not null, original_filename text not null,
        shipment_id bigint references shipments(id) on delete cascade,
        draft_token text, company_id bigint, company_area text, transport_run_id bigint, cargo_order_id bigint,
        folder_id bigint, storage_key text not null, mime_type text, file_size bigint, file_properties jsonb,
        "createdAt" timestamptz, "updatedAt" timestamptz, "createdById" bigint, "updatedById" bigint
      );
      create table protected_documents (
        document_id bigint constraint keep_document references process_documents(id) deferrable initially deferred
      );
      create table log_company_file_deletions (
        id bigserial primary key, application varchar(128) not null,
        area varchar(32) not null, object_key text not null, current_only boolean not null,
        match_prefix boolean not null default false, local_storage_id bigint,
        retry_at timestamptz not null default current_timestamp
      );
    `);
    mount = await mkdtemp(join(tmpdir(), 'crm-pg-removal-'));
    await writeFile(join(mount, '.crm-smb-share'), '');
    share = new MountedDocumentShare(mount);
    const plugin = { db: database, app: { logger: { error: vi.fn() } } } as unknown as Plugin;
    repository = new NocoBaseProcessDocumentsRepository(plugin);
    const objectStorage = {
      area: () => ({
        listKeys: async (prefix: string) => [...objects].filter((key) => key.startsWith(prefix)),
        delete: async (key: string) => objects.delete(key),
      }),
    } as unknown as FileStorageService;
    queue = new FileDeletionQueue(database, objectStorage, 'shipment-deletion-test', vi.fn(), vi.fn());
    storage = {
      store: async () => undefined,
      open: async () => undefined,
      delete: async (key) => objects.delete(key),
      enqueuePrefixDeletion: (prefix, transaction) =>
        queue.enqueuePrefix('process-documents', prefix, transaction as Transaction),
      enqueueDeletion: (keys, transaction) =>
        queue.enqueue('process-documents', keys, {
          transaction: transaction as Transaction | undefined,
        }),
    };
    shared = new SharedProcessDocuments(
      share,
      repository,
      new DocumentScopeService(repository, { assertAccess: vi.fn() }),
      { generate: randomUUID },
      (path, document) =>
        share.importFile(
          path,
          async () => {
            if (!objects.has(document.storageKey)) throw new Error('Нет объекта MinIO');
            return Readable.from([Buffer.from('%PDF-1.7')]);
          },
          document.fileSize,
        ),
      { warn: vi.fn(), error: vi.fn() },
      storage,
    );
    new ProcessDocumentsHooks(
      plugin,
      repository,
      storage,
      {} as ConstructorParameters<typeof ProcessDocumentsHooks>[3],
      new DeleteProcessDocumentsForProcess(repository, storage, shared),
      {} as ConstructorParameters<typeof ProcessDocumentsHooks>[5],
      {} as ConstructorParameters<typeof ProcessDocumentsHooks>[6],
      {} as ConstructorParameters<typeof ProcessDocumentsHooks>[7],
    ).register();
  });

  beforeEach(async () => {
    await rm(join(mount, 'Поставки'), { recursive: true, force: true });
    await database.sequelize.query(
      `truncate log_company_file_deletions, process_documents, process_document_folders,
        shipments, transport_runs, transport_run_shipments cascade`,
    );
    await database.sequelize.query(
      'insert into shipments (id, title, "createdAt", "updatedAt") values (72001, \'Synthetic shipment\', now(), now())',
    );
    objects.clear();
    for (const key of [currentKey, attachedDraftKey, orphanKey, anotherShipmentKey]) objects.add(key);
    await repository.createDocument({
      id: '73001',
      title: 'current.pdf',
      originalFilename: 'current.pdf',
      scope: { mode: 'shipment', shipmentId: '72001' },
      folderId: null,
      storageKey: currentKey,
      mimeType: 'application/pdf',
      fileSize: 1,
      actorId: null,
    });
    await repository.createDocument({
      id: '73002',
      title: 'attached.pdf',
      originalFilename: 'attached.pdf',
      scope: { mode: 'draft', draftToken: 'test-draft' },
      folderId: null,
      storageKey: attachedDraftKey,
      mimeType: 'application/pdf',
      fileSize: 1,
      actorId: null,
    });
    await repository.withTransaction((transaction) =>
      repository.attachDraftToShipment('test-draft', '72001', transaction),
    );
    expect((await repository.findDocumentById('73002'))?.storageKey).toBe(attachedDraftKey);
  });

  afterAll(async () => {
    if (!database) return;
    try {
      await database.sequelize.query(`drop schema if exists ${schema} cascade`);
    } finally {
      await database.close();
      if (mount) await rm(mount, { recursive: true, force: true });
    }
  });

  async function queuedKeys(): Promise<string[]> {
    const [rows] = await database.sequelize.query(
      'select object_key from log_company_file_deletions order by object_key',
    );
    return (rows as Array<{ object_key: string }>).map((row) => row.object_key);
  }

  async function createSharedFolder() {
    const scope = { mode: 'shipment' as const, shipmentId: '72001' };
    const scopes = new DocumentScopeService(repository, { assertAccess: vi.fn() });
    const versions = new DocumentDeletionVersions((value) => createHash('sha256').update(value).digest('hex'));
    const summary = new GetProcessDocumentFolderDeleteSummary(repository, scopes, versions, shared);
    const remove = new DeleteProcessDocumentFolder(repository, scopes, storage, versions, shared);
    const folder = {
      folderId: '81001',
      draftToken: null,
      actor: { isRoot: true, userId: '1', authorizationContext: {} },
    };
    await database.sequelize.query(
      "insert into process_document_folders (id, shipment_id, title) values (81001, 72001, 'Акты')",
    );
    const directory = ['Поставки', '72001', 'Акты'];
    const addFile = async (id: string, title: string) => {
      const source = join(mount, title);
      await writeFile(source, id);
      await repository.withTransaction(async (transaction) => {
        await repository.lockDocumentScope(scope, transaction);
        await share.store([...directory, title], source);
        await repository.createDocument(
          {
            id,
            title,
            originalFilename: title,
            scope,
            folderId: folder.folderId,
            storageKey: sharedDocumentKey(id),
            mimeType: 'text/plain',
            fileSize: id.length,
            actorId: '2',
          },
          transaction,
        );
      });
    };
    return { scope, scopes, summary, remove, versions, folder, directory, addFile };
  }

  it('keeps both files and their rows when a colleague adds a document before the form is saved', async () => {
    const { scope, summary, remove, folder, directory, addFile } = await createSharedFolder();
    const save = (deletionVersion: string) =>
      shared.edit((transaction, recordChange) =>
        remove.execute(
          { ...folder, deletionVersion },
          { collection: 'shipments', recordId: scope.shipmentId, transaction, recordChange },
        ),
      );
    await addFile('73003', 'first.txt');
    const confirmed = await summary.execute(folder);
    expect(confirmed.files).toBe(1);
    await addFile('73004', 'second.txt');
    await expect(save(confirmed.deletionVersion)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
    expect(await repository.listDocumentsInFolders(scope, [folder.folderId])).toHaveLength(2);
    expect(await readFile(join(mount, ...directory, 'first.txt'), 'utf8')).toBe('73003');
    expect(await readFile(join(mount, ...directory, 'second.txt'), 'utf8')).toBe('73004');
    expect(await queuedKeys()).toEqual([]);
    const fresh = await summary.execute(folder);
    expect(fresh.files).toBe(2);
    await save(fresh.deletionVersion);
    expect(await repository.findFolderById(folder.folderId)).toBeNull();
    expect(await repository.listDocumentsInFolders(scope, [folder.folderId])).toEqual([]);
    expect(await readdir(join(mount, 'Поставки', scope.shipmentId))).toEqual([]);
  });

  function workspaceDeletion() {
    const context = { state: {}, can: () => ({}) } as unknown as Context;
    return new DeleteWorkspaceShipments(new NocoBaseWorkspaceDeletion(database, context));
  }

  it('counts scoped folders in PostgreSQL and rolls back a shared rule with a stale local update', async () => {
    await database.sequelize.query(`
      insert into shipments (id, shipment_number, "createdAt", "updatedAt") values (72002, '42', now(), now());
      insert into process_document_folders (id, shipment_id, title, parent_folder_id)
      values (81001, 72001, 'Архив', null), (81002, 72002, 'АРХИВ', null), (81003, 72002, 'Архив', 81002);
    `);
    const plugin = { db: database } as unknown as Plugin;
    const patterns = new NocoBaseDocumentSectionRules(plugin);
    const scopes = new DocumentScopeService(repository, { assertAccess: vi.fn() }, patterns);
    const save = new SaveDocumentAccessChanges(repository, scopes, patterns, vi.fn());
    const editor = new ManageDocumentFolderPatterns(scopes, patterns, new NocoBaseFolderPatternCatalog(plugin));
    const root = { isRoot: true, userId: '1', authorizationContext: {} };
    const actor = { isRoot: false, roles: ['clerk'], userId: '2', authorizationContext: {} };
    const rules = [{ kind: 'role' as const, subject: 'clerk', rights: { read: false } }];
    const preview = await editor.get('81001', root);
    expect(preview).toMatchObject({
      matchCount: 2,
      rules: [],
      matches: ['Поставка №72001 / Архив', 'Поставка №42 / Архив'],
    });
    await save.execute([{ kind: 'pattern', folderId: '81001', key: preview.key, rules, expectedRules: [] }], root);
    await expect(
      save.execute(
        [
          { kind: 'section', section: 'ved', rules, expectedRules: [] },
          { kind: 'pattern', folderId: '81001', key: preview.key, rules: [], expectedRules: rules },
          { kind: 'folder', folderId: '81001', grants: null, expectedGrants: { rules } },
        ],
        root,
      ),
    ).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_CONFLICT',
    });
    expect((await editor.get('81002', root)).rules).toEqual(rules);
    expect(await patterns.read('ved', null)).toEqual([]);
    await database.sequelize.query(`
      insert into shipments (id, "createdAt", "updatedAt") values (72003, now(), now());
      insert into process_document_folders (id, shipment_id, title) values (81004, 72003, 'Архив');
    `);
    await expect(
      scopes.assertFolderAccess('81004', { mode: 'shipment', shipmentId: '72003' }, 'read', actor),
    ).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect((await editor.get('81001', root)).matchCount).toBe(3);
  });

  it.each([-60, 60])(
    'сохраняет редактора после переименования на SMB до внешней замены со сдвигом %i с',
    async (offset) => {
      const { scope, scopes, folder, directory, addFile } = await createSharedFolder();
      await addFile('73003', 'original.txt');
      await database.sequelize.query(
        `update process_documents set file_properties = '{"accessed":"2025-01-01"}' where id = 73003`,
      );
      const rename = new RenameProcessDocumentEntry(repository, scopes, shared);
      await rename.execute({ kind: 'file', id: '73003', title: 'renamed', draftToken: null, actor: folder.actor });
      const path = [...directory, 'renamed.txt'];
      const { modified } = await share.fileVersion(path);
      const editor = async () => {
        const [rows] = await database.sequelize.query(
          'select "updatedById"::text as editor, "updatedAt" as modified from process_documents where id = 73003',
        );
        return rows[0];
      };
      const renamed = { editor: folder.actor.userId, modified: new Date(modified) };
      expect((await repository.findDocumentById('73003'))?.fileProperties).toMatchObject({ accessed: '2025-01-01' });
      expect(await editor()).toEqual(renamed);
      await shared.refresh(scope, folder.folderId, folder.actor);
      expect(await editor()).toEqual(renamed);
      await writeFile(join(mount, ...path), 'OTHER');
      const edited = new Date((Math.ceil(modified / 1000) + offset) * 1000);
      await utimes(join(mount, ...path), edited, edited);
      await shared.refresh(scope, folder.folderId, folder.actor);
      expect(await editor()).toEqual({ editor: null, modified: edited });
    },
  );

  it('сохраняет редактора при первой сверке старой загрузки с более поздним временем в БД', async () => {
    const { scope, folder, addFile } = await createSharedFolder();
    await addFile('73003', 'legacy.txt');
    await database.sequelize.query(
      `update process_documents set "updatedAt" = now() + interval '1 minute' where id = 73003`,
    );
    await shared.refresh(scope, folder.folderId, folder.actor);
    const [rows] = await database.sequelize.query(
      'select "updatedById"::text as editor from process_documents where id = 73003',
    );
    expect(rows).toEqual([{ editor: '2' }]);
  });

  it('очищает оригинал из черновика после переноса на SMB и удаления поставки', async () => {
    await database.sequelize.query('update process_documents set file_size = 8');
    const scope = { mode: 'shipment' as const, shipmentId: '72001' };
    const actor = { isRoot: true, userId: '1', authorizationContext: {} };
    await shared.refresh(scope, null, actor);
    expect(await queuedKeys()).toEqual([currentKey, attachedDraftKey].sort());
    expect(objects.has(attachedDraftKey)).toBe(true);
    expect(await readFile(join(mount, 'Поставки', '72001', 'attached.pdf'), 'utf8')).toBe('%PDF-1.7');
    const action = workspaceDeletion();
    const selection = { shipmentIds: ['72001'], runIds: [] };
    const preview = await action.previewSelection(selection);
    await action.executeSelection({ ...selection, expectedRevision: preview.revision });
    await queue.flush();
    expect([...objects]).toEqual([anotherShipmentKey]);
  });

  it('сохраняет объект в MinIO, если на исходный ключ ещё ссылается другой документ', async () => {
    await database.sequelize.query('update process_documents set file_size = 8');
    await repository.createDocument({
      id: '73003',
      title: 'same.pdf',
      originalFilename: 'same.pdf',
      scope: { mode: 'draft', draftToken: 'another-draft' },
      folderId: null,
      storageKey: attachedDraftKey,
      mimeType: 'application/pdf',
      fileSize: 8,
      actorId: null,
    });
    await shared.refresh({ mode: 'shipment', shipmentId: '72001' }, null, {
      isRoot: true,
      userId: '1',
      authorizationContext: {},
    });
    expect(await queuedKeys()).toEqual([currentKey]);
    await queue.flush();
    expect(objects.has(attachedDraftKey)).toBe(true);
    expect((await repository.findDocumentById('73003'))?.storageKey).toBe(attachedDraftKey);
  });

  it('откатывает копии и замену ключей, когда очередь удаления MinIO недоступна', async () => {
    await database.sequelize.query('update process_documents set file_size = 8');
    const enqueue = vi.spyOn(storage, 'enqueueDeletion').mockRejectedValueOnce(new Error('queue unavailable'));
    try {
      await expect(
        shared.refresh({ mode: 'shipment', shipmentId: '72001' }, null, {
          isRoot: true,
          userId: '1',
          authorizationContext: {},
        }),
      ).rejects.toThrow('queue unavailable');
      expect(await queuedKeys()).toEqual([]);
      expect(await readdir(join(mount, 'Поставки', '72001'))).toEqual([]);
      expect((await repository.findDocumentById('73002'))?.storageKey).toBe(attachedDraftKey);
      expect(objects.has(attachedDraftKey)).toBe(true);
    } finally {
      enqueue.mockRestore();
    }
  });

  it('queues attached draft keys before cascade and deletes storage objects only after commit', async () => {
    await database.sequelize.transaction(async (transaction) => {
      await database.getRepository('shipments').destroy({ filterByTk: 72001, transaction });
      expect(objects.has(attachedDraftKey)).toBe(true);
      expect(objects.has(currentKey)).toBe(true);
    });
    expect(await database.getRepository('shipments').count()).toBe(0);
    expect(await repository.listDocumentsByOwner({ mode: 'shipment', shipmentId: '72001' })).toEqual([]);
    expect(await queuedKeys()).toEqual([attachedDraftKey, currentKey, 'shipments/72001/'].sort());
    await queue.flush();
    expect([...objects]).toEqual([anotherShipmentKey]);
    expect(await queuedKeys()).toEqual([]);
  });

  it('rejects a stale workspace preview before staging newly uploaded files or enqueueing deletions', async () => {
    const action = workspaceDeletion();
    const selection = { shipmentIds: ['72001'], runIds: [] };
    const preview = await action.previewSelection(selection);
    const scope = { mode: 'shipment' as const, shipmentId: '72001' };
    const path = ['Поставки', '72001', 'late.txt'];
    const source = join(mount, 'late.txt');
    await writeFile(source, 'CRM');
    await share.store(path, source);
    await repository.createDocument({
      id: '73003',
      title: 'late.txt',
      originalFilename: 'late.txt',
      scope,
      folderId: null,
      storageKey: sharedDocumentKey('73003'),
      mimeType: 'text/plain',
      fileSize: 3,
      actorId: null,
    });
    await expect(action.executeSelection({ ...selection, expectedRevision: preview.revision })).rejects.toMatchObject({
      code: 'SELECTION_CHANGED',
    });
    expect(await database.getRepository('shipments').count()).toBe(1);
    expect(await repository.listDocumentsByOwner(scope)).toHaveLength(3);
    expect(await readdir(join(mount, 'Поставки', '72001'))).toEqual(['late.txt']);
    expect(await queuedKeys()).toEqual([]);

    const fresh = await action.previewSelection(selection);
    expect(JSON.stringify(fresh)).not.toContain('late.txt');
    await action.executeSelection({ ...selection, expectedRevision: fresh.revision });
    expect(await readdir(join(mount, 'Поставки'))).toEqual([]);
    expect(await queuedKeys()).toEqual([attachedDraftKey, currentKey, 'shipments/72001/'].sort());
  });

  it('invalidates only the affected previews when a file changes or a run gains a folder', async () => {
    await database.sequelize.query(
      'insert into transport_runs (id, "createdAt", "updatedAt") values (71001, now(), now())',
    );
    const action = workspaceDeletion();
    const selection = { shipmentIds: [], runIds: ['71001'] };
    const preview = await action.previewSelection(selection);
    const mixed = { ...selection, shipmentIds: ['72001'] };
    const combined = await action.previewSelection(mixed);
    await database.sequelize.query("update process_documents set title = 'renamed.pdf' where id = 73001");
    expect(await action.previewSelection(selection)).toEqual(preview);
    await expect(action.executeSelection({ ...mixed, expectedRevision: combined.revision })).rejects.toMatchObject({
      code: 'SELECTION_CHANGED',
    });
    await database.sequelize.query(
      "insert into process_document_folders (id, transport_run_id, title) values (81001, 71001, 'Архив')",
    );
    await expect(action.executeSelection({ ...selection, expectedRevision: preview.revision })).rejects.toMatchObject({
      code: 'SELECTION_CHANGED',
    });
    expect(await database.getRepository('transport_runs').count()).toBe(1);
    expect(await database.getRepository('shipments').count()).toBe(1);
    expect(await repository.findFolderById('81001')).toMatchObject({ runId: '71001' });
    expect(await queuedKeys()).toEqual([]);
  });

  it('rejects confirmation while a document writer holds the same scope lock', async () => {
    const action = workspaceDeletion();
    const selection = { shipmentIds: ['72001'], runIds: [] };
    const preview = await action.previewSelection(selection);
    await repository.withTransaction(async (transaction) => {
      await repository.lockDocumentScope({ mode: 'shipment', shipmentId: '72001' }, transaction);
      expect(await action.previewSelection(selection)).toEqual(preview);
      await expect(
        action.executeSelection({ ...selection, expectedRevision: preview.revision, lock: false }),
      ).rejects.toMatchObject({ code: 'SELECTION_CHANGED' });
    });
    expect(await database.getRepository('shipments').count()).toBe(1);
    expect(await queuedKeys()).toEqual([]);
  });

  it('stages only the confirmed shipment folder and excludes shared keys from the deletion queue', async () => {
    await database.sequelize.query(`
      insert into process_document_folders (id, shipment_id, title) values (81001, 72001, 'Архив');
    `);
    const scope = { mode: 'shipment' as const, shipmentId: '72001' };
    await repository.createDocument({
      id: '73003',
      title: 'shared.txt',
      originalFilename: 'shared.txt',
      scope,
      folderId: '81001',
      storageKey: sharedDocumentKey('73003'),
      mimeType: 'text/plain',
      fileSize: 3,
      actorId: null,
    });
    const path = ['Поставки', '72001', 'Архив', 'shared.txt'];
    const source = join(mount, 'source.txt');
    await writeFile(source, 'CRM');
    await share.store(path, source);
    const pending: (() => Promise<SharedEntryChange | null>)[] = [];
    const change = await database.sequelize.transaction(async (transaction) => {
      const options = {
        filter: { id: { $in: [72001] } },
        transaction,
        deferWorkspaceRemoval: (prepare: (typeof pending)[number]) => pending.push(prepare),
      };
      await database.getRepository('shipments').destroy(options);
      expect(pending).toHaveLength(1);
      expect(await readdir(join(mount, ...path.slice(0, -1)))).toEqual(['shared.txt']);
      return pending[0]();
    });
    await change?.commit();
    expect(await readdir(join(mount, 'Поставки'))).toEqual([]);
    expect(await repository.listDocumentsByOwner(scope)).toEqual([]);
    expect(await queuedKeys()).toEqual([attachedDraftKey, currentKey, 'shipments/72001/'].sort());
  });

  it('keeps the shipment and all file metadata when a shared file blocks deletion', async () => {
    const key = sharedDocumentKey('73003');
    await repository.createDocument({
      id: '73003',
      title: 'shared.pdf',
      originalFilename: 'shared.pdf',
      scope: { mode: 'shipment', shipmentId: '72001' },
      folderId: null,
      storageKey: key,
      mimeType: 'application/pdf',
      fileSize: 1,
      actorId: null,
    });
    const shipments = database.getRepository('shipments');
    await expect(shipments.destroy({ filterByTk: 72001 })).rejects.toMatchObject({
      status: 409,
      code: 'OWNER_HAS_SHARED_DOCUMENTS',
    });
    expect(await shipments.count({ filter: { id: 72001 } })).toBe(1);
    expect((await repository.findDocumentById('73001'))?.storageKey).toBe(currentKey);
    expect((await repository.findDocumentById('73002'))?.storageKey).toBe(attachedDraftKey);
    expect((await repository.findDocumentById('73003'))?.storageKey).toBe(key);
    expect(await queuedKeys()).toEqual([]);
  });

  it('waits for an in-flight upload and queues its key before deleting the shipment', async () => {
    let releaseUpload!: () => void;
    let reportUploadReady!: () => void;
    let reportDeletionStarted!: () => void;
    const canCommitUpload = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    const uploadReady = new Promise<void>((resolve) => {
      reportUploadReady = resolve;
    });
    const deletionStarted = new Promise<void>((resolve) => {
      reportDeletionStarted = resolve;
    });
    const scope = { mode: 'shipment', shipmentId: '72001' } as const;
    const newKey = 'shipments/72001/in-flight.pdf';
    const upload = repository.withTransaction(async (transaction) => {
      await repository.lockDocumentScope(scope, transaction);
      await repository.createDocument(
        {
          id: '73003',
          title: 'in-flight.pdf',
          originalFilename: 'in-flight.pdf',
          scope,
          folderId: null,
          storageKey: newKey,
          mimeType: 'application/pdf',
          fileSize: 1,
          actorId: null,
        },
        transaction,
      );
      objects.add(newKey);
      reportUploadReady();
      await canCommitUpload;
    });
    await Promise.race([uploadReady, upload]);
    const lockScope = repository.lockDocumentScope.bind(repository);
    const observeLock = vi.spyOn(repository, 'lockDocumentScope').mockImplementationOnce((owner, transaction) => {
      reportDeletionStarted();
      return lockScope(owner, transaction);
    });
    const deletion = database.getRepository('shipments').destroy({ filterByTk: 72001 });
    try {
      await Promise.race([deletionStarted, deletion]);
      expect(await queuedKeys()).toEqual([]);
    } finally {
      releaseUpload();
      observeLock.mockRestore();
      await Promise.all([upload, deletion]);
    }
    expect(await queuedKeys()).toContain(newKey);
    await queue.flush();
    expect([...objects]).toEqual([anotherShipmentKey]);
  });

  it('restores shipment and documents with no deletion jobs when the transaction rolls back', async () => {
    await expect(
      database.sequelize.transaction(async (transaction) => {
        await database.getRepository('shipments').destroy({ filterByTk: 72001, transaction });
        throw new Error('intentional rollback');
      }),
    ).rejects.toThrow('intentional rollback');
    expect(await database.getRepository('shipments').count()).toBe(1);
    expect(await repository.listDocumentsByOwner({ mode: 'shipment', shipmentId: '72001' })).toHaveLength(2);
    expect(await queuedKeys()).toEqual([]);
    await queue.flush();
    expect([...objects].sort()).toEqual([currentKey, attachedDraftKey, orphanKey, anotherShipmentKey].sort());
  });

  it('keeps shipment and documents when persisting the deletion queue fails', async () => {
    const enqueue = vi.spyOn(storage, 'enqueueDeletion').mockRejectedValueOnce(new Error('queue unavailable'));
    try {
      await expect(
        database.sequelize.transaction(async (transaction) => {
          await database.getRepository('shipments').destroy({ filterByTk: 72001, transaction });
        }),
      ).rejects.toThrow('queue unavailable');
      expect(await database.getRepository('shipments').count()).toBe(1);
      expect(await repository.listDocumentsByOwner({ mode: 'shipment', shipmentId: '72001' })).toHaveLength(2);
      expect(await queuedKeys()).toEqual([]);
      expect(objects.has(attachedDraftKey)).toBe(true);
    } finally {
      enqueue.mockRestore();
    }
  });

  async function formRemoval(kind: 'file' | 'folder') {
    const { scope, scopes, summary, remove, versions, folder, directory, addFile } = await createSharedFolder();
    await addFile('73003', 'original.txt');
    const removeFile = new DeleteProcessDocument(repository, scopes, storage, versions, shared);
    const confirmation = async () => {
      const file = (await shared.refresh(scope, folder.folderId, folder.actor)).files[0];
      return kind === 'file'
        ? `file:${file.id}:${versions.file(file)}`
        : `folder:${folder.folderId}:${(await summary.execute(folder)).deletionVersion}`;
    };
    let removal = await confirmation();
    const confirmAgain = async () => {
      removal = await confirmation();
    };
    const receipts = new NocoBaseFormDocumentReceipts(database);
    const logger = { error: vi.fn(), warn: vi.fn() };
    let save!: (request: Context, next: Next) => Promise<void>;
    const plugin = {
      db: database,
      app: {
        acl: { allow: vi.fn() },
        resourceManager: {
          define: vi.fn(),
          use(handler: typeof save) {
            save = handler;
          },
        },
      },
    } as unknown as Plugin;
    new FormDocumentDraftsController(
      plugin,
      {} as ConstructorParameters<typeof FormDocumentDraftsController>[1],
      {} as ConstructorParameters<typeof FormDocumentDraftsController>[2],
      scopes,
      receipts,
      vi.fn(),
      (target, actor, transaction, recordChange) => {
        const form = { collection: 'shipments' as const, recordId: target.recordId, transaction, recordChange };
        const input = { deletionVersion: target.deletionVersion, actor, draftToken: null };
        return target.field === 'folder'
          ? remove.execute({ ...input, folderId: target.attachmentId }, form)
          : removeFile.execute({ ...input, documentId: target.attachmentId }, form);
      },
      logger,
    ).register();
    const shipments = database.getRepository('shipments');
    const submit = (useRepositoryTransaction = false) => {
      const values = { title: 'Updated shipment' };
      const context = {
        state: { currentUser: { id: 1 }, currentRole: 'root' },
        action: { actionName: 'update', resourceName: 'shipments', params: { filterByTk: 72001, values } },
        get: (name: string) => (name === FORM_DOCUMENT_REMOVALS_HEADER ? `shipments,72001,${removal}` : ''),
        status: 200,
        throw(status: number, message: string) {
          throw Object.assign(new Error(message), { status });
        },
      } as unknown as Context;
      return save(context, async () => {
        if (useRepositoryTransaction) await shipments.update({ filterByTk: 72001, values, context });
        else
          await database.sequelize.transaction(async (transaction) => {
            await shipments.update({ filterByTk: 72001, values, transaction, context });
          });
      });
    };
    return { submit, confirmAgain, shipments, scope, folder, directory, receipts, logger };
  }

  it.each(['file', 'folder'] as const)(
    'restores a network %s when PostgreSQL rejects COMMIT and allows the form to be retried',
    async (kind) => {
      const { submit, confirmAgain, shipments, scope, folder, directory, logger } = await formRemoval(kind);
      // The row deletion succeeds. Only COMMIT checks this reference.
      await database.sequelize.query('insert into protected_documents values (73003)');
      await expect(submit()).rejects.toMatchObject({ original: { code: '23503', constraint: 'keep_document' } });
      expect(await readFile(join(mount, ...directory, 'original.txt'), 'utf8')).toBe('73003');
      if (kind === 'file') {
        // Rollback copied the bytes to a new file without overwriting a possible concurrent upload.
        await expect(submit(true)).rejects.toMatchObject({ status: 409 });
        await confirmAgain();
      }
      await expect(submit(true)).rejects.toThrow();
      expect((await shipments.findOne({ filterByTk: 72001 })).get('title')).toBe('Synthetic shipment');
      expect(await repository.findFolderById(folder.folderId)).toMatchObject({ shipmentId: scope.shipmentId });
      expect(await repository.findDocumentById('73003')).toMatchObject({ folderId: folder.folderId });
      expect(await readFile(join(mount, ...directory, 'original.txt'), 'utf8')).toBe('73003');
      expect(await readdir(join(mount, 'Поставки', scope.shipmentId))).toEqual(['Акты']);
      expect(await queuedKeys()).toEqual([]);

      await database.sequelize.query('delete from protected_documents where document_id = 73003');
      if (kind === 'file') await confirmAgain();
      await submit(true);
      expect(logger.error).not.toHaveBeenCalled();
      expect((await shipments.findOne({ filterByTk: 72001 })).get('title')).toBe('Updated shipment');
      expect(await repository.findDocumentById('73003')).toBeNull();
      if (kind === 'folder') {
        expect(await repository.findFolderById(folder.folderId)).toBeNull();
        expect(await readdir(join(mount, 'Поставки', scope.shipmentId))).toEqual([]);
      } else {
        expect(await repository.findFolderById(folder.folderId)).toMatchObject({ shipmentId: scope.shipmentId });
        expect(await readdir(join(mount, ...directory))).toEqual([]);
      }
    },
  );

  it('keeps both files if a colleague takes the original path before rollback can restore it', async () => {
    const { submit, directory, receipts, logger } = await formRemoval('file');
    const original = join(mount, ...directory, 'original.txt');
    await database.sequelize.query('insert into protected_documents values (73003)');
    const watch = receipts.watch.bind(receipts);
    vi.spyOn(receipts, 'watch').mockImplementationOnce(async (transaction) => {
      const observed = await watch(transaction);
      return {
        ...observed,
        readStatus: async () => {
          await writeFile(original, 'new file', { flag: 'wx' });
          return observed.readStatus();
        },
      };
    });
    await expect(submit()).rejects.toMatchObject({ original: { code: '23503', constraint: 'keep_document' } });
    expect(await repository.findDocumentById('73003')).toMatchObject({ title: 'original.txt' });
    expect(await readFile(original, 'utf8')).toBe('new file');
    const [backup] = (await readdir(join(mount, ...directory))).filter((name) => name.startsWith('.crm-change-'));
    expect(await readFile(join(mount, ...directory, backup, 'entry'), 'utf8')).toBe('73003');
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), expect.any(String), {
      transactionId: expect.stringMatching(/^\d+$/),
      operation: 'rollback',
      recoveryId: backup,
    });
  });

  it('retains the staged bytes when the database cannot confirm a form submission', async () => {
    const { submit, directory, receipts, logger } = await formRemoval('file');
    const watch = receipts.watch.bind(receipts);
    vi.spyOn(receipts, 'watch').mockImplementationOnce(async (transaction) => {
      const observed = await watch(transaction);
      return {
        ...observed,
        readStatus: async () => {
          throw new Error('test connection lost');
        },
      };
    });
    await expect(submit(true)).rejects.toMatchObject({ status: 503 });
    expect(logger.error).toHaveBeenCalledOnce();
    expect(await repository.findDocumentById('73003')).toBeNull();
    const entries = await readdir(join(mount, ...directory));
    expect(entries).toEqual([expect.stringMatching(/^\.crm-change-/)]);
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), expect.any(String), {
      transactionId: expect.stringMatching(/^\d+$/),
      recoveryIds: entries,
    });
    expect(await readFile(join(mount, ...directory, entries[0], 'entry'), 'utf8')).toBe('73003');
  });
});
