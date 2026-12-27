/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import type { Transaction } from '@nocobase/database';
import { withStorageTransaction } from '@log-company/plugin-file-storage';
import { createHash } from 'node:crypto';
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';
import { documentScopeLockKey, type DocumentScope } from '../../../domain/documents/DocumentScope';
import type {
  CreateDocumentRecordInput,
  CreateFolderRecordInput,
  DocumentFolderRecord,
  ProcessDocumentRecord,
  ProcessDocumentsRepository,
  SharedDocumentMetadata,
  TransactionContext,
  WorkspaceDocumentSelection,
} from '../../../application/ports/ProcessDocumentsRepository';

import type { CompanyDocumentArea, FolderAccess } from '../../../../contracts/processDocuments';

const SHIPMENTS_COLLECTION = 'shipments';
const FOLDERS_COLLECTION = 'process_document_folders';
const DOCUMENTS_COLLECTION = 'process_documents';

function selectWithAuthors(collection: typeof FOLDERS_COLLECTION | typeof DOCUMENTS_COLLECTION) {
  return `select entry.*,
                 coalesce(nullif(creator.nickname, ''), creator.username, '') as author,
                 coalesce(nullif(editor.nickname, ''), editor.username, '') as "updatedByName"
          from ${collection} entry
          left join users creator on creator.id = entry."createdById"
          left join users editor on editor.id = entry."updatedById"`;
}

function documentLockName(scope: DocumentScope): string {
  return `log-company:documents:${documentScopeLockKey(scope)}`;
}

interface FolderRow {
  access_grants?: FolderAccess | null;
  id: string | number | bigint;
  title: string;
  shipment_id: string | number | bigint | null;
  draft_token: string | null;
  company_id?: string | number | null;
  company_area?: CompanyDocumentArea | null;
  transport_run_id?: string | number | null;
  cargo_order_id?: string | number | null;
  parent_folder_id: string | number | bigint | null;
  createdById: string | number | bigint | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  author?: string | null;
  updatedByName?: string | null;
}

interface DocumentRow {
  file_properties?: ProcessDocumentRecord['fileProperties'] | string | null;
  id: string | number | bigint;
  title: string;
  original_filename: string;
  shipment_id: string | number | bigint | null;
  draft_token: string | null;
  company_id?: string | number | null;
  company_area?: CompanyDocumentArea | null;
  transport_run_id?: string | number | null;
  cargo_order_id?: string | number | null;
  folder_id: string | number | bigint | null;
  storage_key: string;
  mime_type: string | null;
  file_size: string | number | bigint | null;
  createdById: string | number | bigint | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  author?: string | null;
  updatedByName?: string | null;
}

export class NocoBaseProcessDocumentsRepository implements ProcessDocumentsRepository {
  constructor(private readonly plugin: Plugin) {}

  async withTransaction<T>(
    work: (transaction: TransactionContext) => Promise<T>,
    onRollback?: () => Promise<void>,
  ): Promise<T> {
    if (onRollback) return withStorageTransaction(this.plugin.db, work, onRollback);
    return this.plugin.db.sequelize.transaction((transaction) => work(transaction));
  }

  async lockDocumentScope(scope: DocumentScope, transaction: TransactionContext): Promise<void> {
    await this.plugin.db.sequelize.query('select pg_advisory_xact_lock(hashtextextended(:owner, 0))', {
      replacements: { owner: documentLockName(scope) },
      transaction: this.asTransaction(transaction),
    });
  }

  async workspaceDocumentRevision({
    runIds,
    shipmentIds,
    lock,
    transaction,
  }: WorkspaceDocumentSelection): Promise<string | null> {
    const tx = this.asTransaction(transaction);
    if (lock) {
      // The workspace already holds the owner rows. An upload may hold a scope lock and need those rows for its FK.
      const owners = [
        ...runIds.map((runId) => documentLockName({ mode: 'run', runId })),
        ...shipmentIds.map((shipmentId) => documentLockName({ mode: 'shipment', shipmentId })),
      ].sort();
      const [locks] = (await this.plugin.db.sequelize.query(
        `select pg_try_advisory_xact_lock(hashtextextended(owner, 0)) as locked
         from unnest($1::text[]) as scopes(owner)`,
        { bind: [owners], transaction: tx },
      )) as [Array<{ locked: boolean }>, unknown];
      if (locks.length !== owners.length || locks.some(({ locked }) => !locked)) return null;
    }

    // Take a fresh snapshot after locking. xmin identifies a row version even for same-size file replacements.
    const selected = 'shipment_id = any($1::bigint[]) or transport_run_id = any($2::bigint[])';
    const [rows] = await this.plugin.db.sequelize.query(
      `select 'file' as kind, id::text as id, xmin::text as version from ${DOCUMENTS_COLLECTION} where ${selected}
       union all
       select 'folder', id::text, xmin::text from ${FOLDERS_COLLECTION} where ${selected}
       order by kind, id`,
      { bind: [shipmentIds, runIds], transaction: tx },
    );
    return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }

  async shipmentExists(shipmentId: string, transaction?: TransactionContext): Promise<boolean> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select id from ${SHIPMENTS_COLLECTION} where id = :shipmentId limit 1`,
      {
        replacements: { shipmentId },
        transaction: this.asTransaction(transaction),
      },
    )) as [Array<{ id: string }>, unknown];
    return rows.length > 0;
  }

  async draftHasRecordsOwnedByOther(
    draftToken: string,
    actorId: string,
    transaction?: TransactionContext,
  ): Promise<boolean> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        select 1
        from (
          select "createdById" from ${FOLDERS_COLLECTION} where shipment_id is null and draft_token = :draftToken
          union all
          select "createdById" from ${DOCUMENTS_COLLECTION} where shipment_id is null and draft_token = :draftToken
        ) draft_records
        where "createdById" is null or "createdById" <> :actorId
        limit 1
      `,
      { replacements: { draftToken, actorId }, transaction: this.asTransaction(transaction) },
    )) as [Array<{ value: number }>, unknown];
    return rows.length > 0;
  }

  async listDraftFolders(draftToken: string, transaction: TransactionContext): Promise<DocumentFolderRecord[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select * from ${FOLDERS_COLLECTION} where shipment_id is null and draft_token = :draftToken`,
      { replacements: { draftToken }, transaction: this.asTransaction(transaction) },
    )) as [FolderRow[], unknown];
    return rows.map((row) => this.mapFolder(row));
  }

  async findFolderById(
    id: string,
    transaction?: TransactionContext,
    withAuthors = false,
  ): Promise<DocumentFolderRecord | null> {
    const select = withAuthors ? selectWithAuthors(FOLDERS_COLLECTION) : `select * from ${FOLDERS_COLLECTION} entry`;
    const [rows] = (await this.plugin.db.sequelize.query(`${select} where entry.id = :id limit 1`, {
      replacements: { id },
      transaction: this.asTransaction(transaction),
    })) as [FolderRow[], unknown];
    return rows[0] ? this.mapFolder(rows[0]) : null;
  }

  async findDocumentById(id: string, transaction?: TransactionContext): Promise<ProcessDocumentRecord | null> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select * from ${DOCUMENTS_COLLECTION} where id = :id limit 1`,
      { replacements: { id }, transaction: this.asTransaction(transaction) },
    )) as [DocumentRow[], unknown];
    return rows[0] ? this.mapDocument(rows[0]) : null;
  }

  async listFolders(
    scope: DocumentScope,
    parentFolderId: string | null,
    transaction?: TransactionContext,
  ): Promise<DocumentFolderRecord[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        ${selectWithAuthors(FOLDERS_COLLECTION)}
        where ${this.scopePredicate(scope, 'entry')}
          and ((:parentFolderId is null and entry.parent_folder_id is null) or entry.parent_folder_id = :parentFolderId)
        order by entry.title asc, entry.id asc
      `,
      {
        replacements: { ...this.scopeReplacements(scope), parentFolderId },
        transaction: this.asTransaction(transaction),
      },
    )) as [FolderRow[], unknown];
    return rows.map((row) => this.mapFolder(row));
  }

  async listDocuments(
    scope: DocumentScope,
    folderId: string | null,
    transaction?: TransactionContext,
  ): Promise<ProcessDocumentRecord[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        ${selectWithAuthors(DOCUMENTS_COLLECTION)}
        where ${this.scopePredicate(scope, 'entry')}
          and ((:folderId is null and entry.folder_id is null) or entry.folder_id = :folderId)
        order by entry.title asc, entry.id asc
      `,
      { replacements: { ...this.scopeReplacements(scope), folderId }, transaction: this.asTransaction(transaction) },
    )) as [DocumentRow[], unknown];
    return rows.map((row) => this.mapDocument(row));
  }

  async listChildFolders(
    scope: DocumentScope,
    parentFolderId: string,
    transaction?: TransactionContext,
  ): Promise<DocumentFolderRecord[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        select *
        from ${FOLDERS_COLLECTION}
        where parent_folder_id = :parentFolderId and ${this.scopePredicate(scope)}
      `,
      {
        replacements: { ...this.scopeReplacements(scope), parentFolderId },
        transaction: this.asTransaction(transaction),
      },
    )) as [FolderRow[], unknown];
    return rows.map((row) => this.mapFolder(row));
  }

  async listFolderTitles(
    scope: DocumentScope,
    parentFolderId: string | null,
    transaction?: TransactionContext,
  ): Promise<string[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        select title
        from ${FOLDERS_COLLECTION}
        where ${this.scopePredicate(scope)}
          and ((:parentFolderId is null and parent_folder_id is null) or parent_folder_id = :parentFolderId)
      `,
      {
        replacements: { ...this.scopeReplacements(scope), parentFolderId },
        transaction: this.asTransaction(transaction),
      },
    )) as [Array<{ title: string }>, unknown];
    return rows.map((row) => String(row.title));
  }

  async listDocumentTitles(
    scope: DocumentScope,
    folderId: string | null,
    transaction?: TransactionContext,
  ): Promise<string[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        select title
        from ${DOCUMENTS_COLLECTION}
        where ${this.scopePredicate(scope)}
          and ((:folderId is null and folder_id is null) or folder_id = :folderId)
      `,
      {
        replacements: { ...this.scopeReplacements(scope), folderId },
        transaction: this.asTransaction(transaction),
      },
    )) as [Array<{ title: string }>, unknown];
    return rows.map((row) => String(row.title));
  }

  async listDocumentsInFolders(
    scope: DocumentScope,
    folderIds: string[],
    transaction?: TransactionContext,
  ): Promise<ProcessDocumentRecord[]> {
    if (!folderIds.length) {
      return [];
    }
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        select *
        from ${DOCUMENTS_COLLECTION}
        where folder_id in (:folderIds) and ${this.scopePredicate(scope)}
      `,
      {
        replacements: { ...this.scopeReplacements(scope), folderIds },
        transaction: this.asTransaction(transaction),
      },
    )) as [DocumentRow[], unknown];
    return rows.map((row) => this.mapDocument(row));
  }

  async listFoldersByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' }>,
    transaction: TransactionContext,
  ): Promise<DocumentFolderRecord[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select * from ${FOLDERS_COLLECTION} where ${this.scopePredicate(owner)}`,
      { replacements: this.scopeReplacements(owner), transaction: this.asTransaction(transaction) },
    )) as [FolderRow[], unknown];
    return rows.map((row) => this.mapFolder(row));
  }

  async listDocumentsByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>,
    transaction?: TransactionContext,
  ): Promise<ProcessDocumentRecord[]> {
    const [rows] = (await this.plugin.db.sequelize.query(
      `select * from ${DOCUMENTS_COLLECTION} where ${this.scopePredicate(owner)} order by id asc`,
      {
        replacements: this.scopeReplacements(owner),
        transaction: this.asTransaction(transaction),
      },
    )) as [DocumentRow[], unknown];
    return rows.map((row) => this.mapDocument(row));
  }

  async createFolder(input: CreateFolderRecordInput, transaction?: TransactionContext): Promise<DocumentFolderRecord> {
    const now = new Date();
    const shipmentId = input.scope.mode === 'shipment' ? input.scope.shipmentId : null;
    const companyId = 'companyId' in input.scope ? input.scope.companyId : null;
    const companyArea = input.scope.mode === 'company' ? input.scope.companyArea ?? null : null;
    const runId = input.scope.mode === 'run' ? input.scope.runId : null;
    const cargoOrderId = input.scope.mode === 'cargo' ? input.scope.cargoOrderId : null;
    const draftToken = input.scope.mode === 'draft' ? input.scope.draftToken : null;
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        insert into ${FOLDERS_COLLECTION}
          (id, title, shipment_id, draft_token, company_id, company_area, cargo_order_id, transport_run_id, parent_folder_id, "createdAt", "updatedAt", "createdById", "updatedById")
        values
          (:id, :title, :shipmentId, :draftToken, :companyId, :companyArea, :cargoOrderId, :runId, :parentFolderId, :now, :now, :actorId, :actorId)
        returning *
      `,
      {
        replacements: {
          id: input.id,
          title: input.title,
          shipmentId,
          draftToken,
          companyId,
          companyArea,
          cargoOrderId,
          runId,
          parentFolderId: input.parentFolderId,
          actorId: input.actorId,
          now,
        },
        transaction: this.asTransaction(transaction),
      },
    )) as [FolderRow[], unknown];
    return this.mapFolder(rows[0]);
  }

  async createDocument(
    input: CreateDocumentRecordInput,
    transaction?: TransactionContext,
  ): Promise<ProcessDocumentRecord> {
    const now = new Date();
    const shipmentId = input.scope.mode === 'shipment' ? input.scope.shipmentId : null;
    const companyId = 'companyId' in input.scope ? input.scope.companyId : null;
    const companyArea = input.scope.mode === 'company' ? input.scope.companyArea ?? null : null;
    const runId = input.scope.mode === 'run' ? input.scope.runId : null;
    const cargoOrderId = input.scope.mode === 'cargo' ? input.scope.cargoOrderId : null;
    const draftToken = input.scope.mode === 'draft' ? input.scope.draftToken : null;
    const [rows] = (await this.plugin.db.sequelize.query(
      `
        insert into ${DOCUMENTS_COLLECTION}
          (
            id, title, original_filename, shipment_id, draft_token, company_id, company_area, cargo_order_id, transport_run_id, folder_id, storage_key, mime_type,
            file_size, "createdAt", "updatedAt", "createdById", "updatedById"
          )
        values
          (
            :id, :title, :originalFilename, :shipmentId, :draftToken, :companyId, :companyArea, :cargoOrderId, :runId, :folderId, :storageKey, :mimeType,
            :fileSize, :now, :updatedAt, :actorId, :actorId
          )
        returning *
      `,
      {
        replacements: {
          id: input.id,
          title: input.title,
          originalFilename: input.originalFilename,
          shipmentId,
          draftToken,
          companyId,
          companyArea,
          cargoOrderId,
          runId,
          folderId: input.folderId,
          storageKey: input.storageKey,
          mimeType: input.mimeType,
          fileSize: input.fileSize,
          actorId: input.actorId,
          updatedAt: input.updatedAt ?? now,
          now,
        },
        transaction: this.asTransaction(transaction),
      },
    )) as [DocumentRow[], unknown];
    return this.mapDocument(rows[0]);
  }

  async setFolderGrants(
    id: string,
    grants: FolderAccess | null,
    actorId: string | null,
    expectedGrants?: FolderAccess | null,
    transaction?: TransactionContext,
  ): Promise<void> {
    const [rows] = await this.plugin.db.sequelize.query(
      `update ${FOLDERS_COLLECTION} set access_grants = cast(:grants as jsonb), "updatedAt" = now(), "updatedById" = :actorId
       where id = :id and (not :hasExpected or access_grants is not distinct from cast(:expected as jsonb))
       returning id`,
      {
        replacements: {
          id,
          actorId,
          grants: grants === null ? null : JSON.stringify(grants),
          hasExpected: expectedGrants !== undefined,
          expected: expectedGrants == null ? null : JSON.stringify(expectedGrants),
        },
        transaction: this.asTransaction(transaction),
      },
    );
    if (!rows.length) {
      if (expectedGrants !== undefined) {
        throw new ProcessDocumentsError(
          'DOCUMENT_ACCESS_CONFLICT',
          'Права папки уже изменились. Откройте окно заново.',
        );
      }
      throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка больше не существует.');
    }
  }

  async renameEntry(
    kind: 'folder' | 'file',
    id: string,
    title: string,
    actorId: string | null,
    transaction: TransactionContext,
    updatedAt?: Date,
  ): Promise<void> {
    const collection = kind === 'folder' ? FOLDERS_COLLECTION : DOCUMENTS_COLLECTION;
    const recordVersion = kind === 'file' && updatedAt;
    const [rows] = await this.plugin.db.sequelize.query(
      `update ${collection} set title = :title, "updatedAt" = coalesce(:updatedAt, CURRENT_TIMESTAMP),
       "updatedById" = :actorId
       ${recordVersion ? ", file_properties = coalesce(file_properties, '{}'::jsonb) || cast(:version as jsonb)" : ''}
       where id = :id returning id`,
      {
        replacements: {
          id,
          title,
          actorId,
          updatedAt: updatedAt ?? null,
          ...(recordVersion && { version: JSON.stringify({ renamedModifiedAt: updatedAt.getTime() }) }),
        },
        transaction: this.asTransaction(transaction),
      },
    );
    if (!rows.length) {
      throw new ProcessDocumentsError(
        kind === 'folder' ? 'FOLDER_NOT_FOUND' : 'DOCUMENT_NOT_FOUND',
        'Файл или папка больше не существует.',
      );
    }
  }

  async deleteFolder(id: string, transaction?: TransactionContext): Promise<void> {
    await this.plugin.db.sequelize.query(`delete from ${FOLDERS_COLLECTION} where id = :id`, {
      replacements: { id },
      transaction: this.asTransaction(transaction),
    });
  }

  async replaceDocumentStorageKey(id: string, key: string, transaction: TransactionContext): Promise<void> {
    const [rows] = await this.plugin.db.sequelize.query(
      `update ${DOCUMENTS_COLLECTION} set storage_key = :key where id = :id returning id`,
      { replacements: { id, key }, transaction: this.asTransaction(transaction) },
    );
    if (!rows.length) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Документ больше не существует.');
  }

  async unreferencedStorageKeys(keys: readonly string[], transaction: TransactionContext): Promise<string[]> {
    // Two scopes can import the last references to one legacy object at once. Check in a
    // fresh snapshot after serialising the candidates, always in the same lock order.
    const options = { bind: [[...new Set(keys)].sort()], transaction: this.asTransaction(transaction) };
    await this.plugin.db.sequelize.query(
      'select pg_advisory_xact_lock(hashtextextended(key, 1)) from unnest($1::text[]) as candidates(key)',
      options,
    );
    const [rows] = (await this.plugin.db.sequelize.query(
      `select key from unnest($1::text[]) as candidates(key)
       where not exists (select 1 from ${DOCUMENTS_COLLECTION} where storage_key = candidates.key)`,
      options,
    )) as [Array<{ key: string }>, unknown];
    return rows.map(({ key }) => key);
  }

  async updateDocumentMetadata(
    id: string,
    metadata: SharedDocumentMetadata,
    transaction: TransactionContext,
    actorId?: string | null,
  ): Promise<void> {
    const [rows] = await this.plugin.db.sequelize.query(
      `update ${DOCUMENTS_COLLECTION}
       set title = :title, file_size = :fileSize, mime_type = :mimeType, "updatedAt" = :updatedAt
       ${actorId === undefined ? '' : ', "updatedById" = :actorId'}
       where id = :id returning id`,
      { replacements: { id, ...metadata, actorId: actorId ?? null }, transaction: this.asTransaction(transaction) },
    );
    if (!rows.length) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Документ больше не существует.');
  }

  async updateFileProperties(
    id: string,
    properties: NonNullable<ProcessDocumentRecord['fileProperties']>,
    transaction: TransactionContext,
  ): Promise<void> {
    const [rows] = await this.plugin.db.sequelize.query(
      `update ${DOCUMENTS_COLLECTION} set file_properties = :properties where id = :id returning id`,
      { replacements: { id, properties: JSON.stringify(properties) }, transaction: this.asTransaction(transaction) },
    );
    if (!rows.length) throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Документ больше не существует.');
  }

  async hasSharedDocuments(
    scope: DocumentScope,
    folderId: string | null,
    transaction?: TransactionContext,
  ): Promise<boolean> {
    const [rows] = await this.plugin.db.sequelize.query(
      `with recursive folders as (
         select id from ${FOLDERS_COLLECTION} where id = :folderId and ${this.scopePredicate(scope)}
         union
         select f.id from ${FOLDERS_COLLECTION} f join folders p on p.id = f.parent_folder_id
         where ${this.scopePredicate(scope, 'f')}
       )
       select 1 from ${DOCUMENTS_COLLECTION} d
       where ${this.scopePredicate(scope, 'd')} and d.storage_key like 'smb:%'
         and (:folderId is null or d.folder_id in (select id from folders))
       limit 1`,
      { replacements: { ...this.scopeReplacements(scope), folderId }, transaction: this.asTransaction(transaction) },
    );
    return rows.length > 0;
  }

  async deleteDocument(id: string, transaction?: TransactionContext): Promise<void> {
    await this.plugin.db.sequelize.query(`delete from ${DOCUMENTS_COLLECTION} where id = :id`, {
      replacements: { id },
      transaction: this.asTransaction(transaction),
    });
  }

  async deleteDocumentsByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>,
    transaction?: TransactionContext,
  ): Promise<void> {
    await this.plugin.db.sequelize.query(`delete from ${DOCUMENTS_COLLECTION} where ${this.scopePredicate(owner)}`, {
      replacements: this.scopeReplacements(owner),
      transaction: this.asTransaction(transaction),
    });
  }

  async deleteFoldersByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>,
    transaction?: TransactionContext,
  ): Promise<void> {
    await this.plugin.db.sequelize.query(`delete from ${FOLDERS_COLLECTION} where ${this.scopePredicate(owner)}`, {
      replacements: this.scopeReplacements(owner),
      transaction: this.asTransaction(transaction),
    });
  }

  async attachDraftToShipment(
    draftToken: string,
    shipmentId: string,
    transaction?: TransactionContext,
    actorId: string | null = null,
  ): Promise<void> {
    const queryOptions = {
      replacements: { shipmentId, draftToken, actorId },
      transaction: this.asTransaction(transaction),
    };
    await this.plugin.db.sequelize.query(
      `
        update ${FOLDERS_COLLECTION}
        set shipment_id = :shipmentId, draft_token = null, "updatedAt" = now(), "updatedById" = :actorId
        where shipment_id is null and draft_token = :draftToken
      `,
      queryOptions,
    );
    await this.plugin.db.sequelize.query(
      `
        update ${DOCUMENTS_COLLECTION}
        set shipment_id = :shipmentId, draft_token = null, "updatedAt" = now(), "updatedById" = :actorId
        where shipment_id is null and draft_token = :draftToken
      `,
      queryOptions,
    );
  }

  private scopePredicate(scope: DocumentScope, alias = ''): string {
    const prefix = alias ? `${alias}.` : '';
    if (scope.mode === 'cargo') return `${prefix}cargo_order_id = :cargoOrderId`;
    if (scope.mode === 'run') return `${prefix}transport_run_id = :runId`;
    if (scope.mode === 'company') {
      const area = scope.companyArea ? '= :companyArea' : 'is null';
      return `${prefix}company_id = :companyId and ${prefix}transport_run_id is null and ${prefix}company_area ${area}`;
    }
    return scope.mode === 'shipment'
      ? `${prefix}shipment_id = :shipmentId`
      : `${prefix}shipment_id is null and ${prefix}draft_token = :draftToken`;
  }

  private scopeReplacements(scope: DocumentScope): Record<string, string> {
    if (scope.mode === 'cargo') return { cargoOrderId: scope.cargoOrderId };
    if (scope.mode === 'run') return { runId: scope.runId };
    if (scope.mode === 'company') {
      return { companyId: scope.companyId, ...(scope.companyArea && { companyArea: scope.companyArea }) };
    }
    return scope.mode === 'shipment' ? { shipmentId: scope.shipmentId } : { draftToken: scope.draftToken };
  }

  private asTransaction(transaction?: TransactionContext): Transaction | undefined {
    return transaction as Transaction | undefined;
  }

  private mapFolder(row: FolderRow): DocumentFolderRecord {
    return {
      id: String(row.id),
      title: row.title,
      shipmentId: row.shipment_id == null ? null : String(row.shipment_id),
      draftToken: row.draft_token || null,
      companyId: row.company_id == null ? null : String(row.company_id),
      ...(row.company_area && { companyArea: row.company_area }),
      ...(row.cargo_order_id != null && { cargoOrderId: String(row.cargo_order_id) }),
      runId: row.transport_run_id == null ? null : String(row.transport_run_id),
      grants: row.access_grants ?? null,
      parentFolderId: row.parent_folder_id == null ? null : String(row.parent_folder_id),
      createdById: row.createdById == null ? null : String(row.createdById),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      author: row.author || '',
      updatedByName: row.updatedByName || '',
    };
  }

  private mapDocument(row: DocumentRow): ProcessDocumentRecord {
    return {
      fileProperties:
        typeof row.file_properties === 'string' ? JSON.parse(row.file_properties) : row.file_properties ?? undefined,
      id: String(row.id),
      title: row.title,
      originalFilename: row.original_filename,
      shipmentId: row.shipment_id == null ? null : String(row.shipment_id),
      draftToken: row.draft_token || null,
      companyId: row.company_id == null ? null : String(row.company_id),
      ...(row.company_area && { companyArea: row.company_area }),
      ...(row.cargo_order_id != null && { cargoOrderId: String(row.cargo_order_id) }),
      runId: row.transport_run_id == null ? null : String(row.transport_run_id),
      folderId: row.folder_id == null ? null : String(row.folder_id),
      storageKey: row.storage_key,
      mimeType: row.mime_type || 'application/octet-stream',
      fileSize: Number(row.file_size || 0),
      createdById: row.createdById == null ? null : String(row.createdById),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      author: row.author || '',
      updatedByName: row.updatedByName || '',
    };
  }
}
