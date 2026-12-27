/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CompanyDocumentTarget, DocumentScope } from '../../domain/documents/DocumentScope';

import type { DocumentFormResource, FolderAccess } from '../../../contracts/processDocuments';

export interface TransactionContext {
  afterCommit?(callback: () => void | Promise<void>): void;
}

export interface WorkspaceDocumentSelection {
  runIds: readonly string[];
  shipmentIds: readonly string[];
  lock: boolean;
  transaction: TransactionContext;
}

export interface DocumentActor {
  userId: string | null;
  isRoot: boolean;
  roles?: readonly string[];
  authorizationContext: unknown;
  creatingOwner?: { resource: DocumentFormResource; recordId: string };
}

export interface DocumentFolderRecord extends CompanyDocumentTarget {
  grants?: FolderAccess | null;
  id: string;
  title: string;
  shipmentId: string | null;
  draftToken: string | null;
  parentFolderId: string | null;
  createdById: string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  author?: string;
  updatedByName?: string;
}

export interface DocumentFileProperties {
  created?: string;
  accessed?: string;
  modified?: string;
  attributes?: number;
}

export type DocumentFilePropertyChanges = { [K in keyof DocumentFileProperties]?: DocumentFileProperties[K] | null };

export interface ProcessDocumentRecord extends CompanyDocumentTarget {
  // Only from a live SMB listing or a completed copy. Never exposed as a raw identifier.
  sharedIdentity?: string;
  fileProperties?: DocumentFileProperties & { contentModifiedAt?: number; renamedModifiedAt?: number };
  id: string;
  title: string;
  originalFilename: string;
  shipmentId: string | null;
  draftToken: string | null;
  folderId: string | null;
  storageKey: string;
  mimeType: string;
  fileSize: number;
  createdById: string | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  author?: string;
  updatedByName?: string;
}

export interface CreateFolderRecordInput {
  id: string;
  title: string;
  scope: DocumentScope;
  parentFolderId: string | null;
  actorId: string | null;
}

export interface CreateDocumentRecordInput {
  updatedAt?: Date;
  id: string;
  title: string;
  originalFilename: string;
  scope: DocumentScope;
  folderId: string | null;
  storageKey: string;
  mimeType: string;
  fileSize: number;
  actorId: string | null;
}

export interface SharedDocumentMetadata {
  title: string;
  mimeType: string;
  fileSize: number;
  updatedAt: Date;
}

export interface ProcessDocumentsRepository {
  withTransaction<T>(
    work: (transaction: TransactionContext) => Promise<T>,
    onRollback?: () => Promise<void>,
  ): Promise<T>;
  shipmentExists(shipmentId: string, transaction?: TransactionContext): Promise<boolean>;
  draftHasRecordsOwnedByOther(draftToken: string, actorId: string, transaction?: TransactionContext): Promise<boolean>;
  listDraftFolders(draftToken: string, transaction: TransactionContext): Promise<DocumentFolderRecord[]>;
  findFolderById(
    id: string,
    transaction?: TransactionContext,
    withAuthors?: boolean,
  ): Promise<DocumentFolderRecord | null>;
  findDocumentById(id: string, transaction?: TransactionContext): Promise<ProcessDocumentRecord | null>;
  listFolders(
    scope: DocumentScope,
    parentFolderId: string | null,
    transaction?: TransactionContext,
  ): Promise<DocumentFolderRecord[]>;
  listDocuments(
    scope: DocumentScope,
    folderId: string | null,
    transaction?: TransactionContext,
  ): Promise<ProcessDocumentRecord[]>;
  listChildFolders(
    scope: DocumentScope,
    parentFolderId: string,
    transaction?: TransactionContext,
  ): Promise<DocumentFolderRecord[]>;
  listFolderTitles(
    scope: DocumentScope,
    parentFolderId: string | null,
    transaction?: TransactionContext,
  ): Promise<string[]>;
  listDocumentTitles(
    scope: DocumentScope,
    folderId: string | null,
    transaction?: TransactionContext,
  ): Promise<string[]>;
  listDocumentsInFolders(
    scope: DocumentScope,
    folderIds: string[],
    transaction?: TransactionContext,
  ): Promise<ProcessDocumentRecord[]>;
  listFoldersByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' }>,
    transaction: TransactionContext,
  ): Promise<DocumentFolderRecord[]>;
  listDocumentsByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>,
    transaction?: TransactionContext,
  ): Promise<ProcessDocumentRecord[]>;
  createFolder(input: CreateFolderRecordInput, transaction?: TransactionContext): Promise<DocumentFolderRecord>;
  lockDocumentScope(scope: DocumentScope, transaction: TransactionContext): Promise<void>;
  workspaceDocumentRevision(selection: WorkspaceDocumentSelection): Promise<string | null>;
  createDocument(input: CreateDocumentRecordInput, transaction?: TransactionContext): Promise<ProcessDocumentRecord>;
  setFolderGrants?(
    id: string,
    grants: FolderAccess | null,
    actorId: string | null,
    expectedGrants?: FolderAccess | null,
    transaction?: TransactionContext,
  ): Promise<void>;
  renameEntry(
    kind: 'folder' | 'file',
    id: string,
    title: string,
    actorId: string | null,
    transaction: TransactionContext,
    updatedAt?: Date,
  ): Promise<void>;
  replaceDocumentStorageKey(id: string, key: string, transaction: TransactionContext): Promise<void>;
  unreferencedStorageKeys(keys: readonly string[], transaction: TransactionContext): Promise<string[]>;
  updateDocumentMetadata(
    id: string,
    metadata: SharedDocumentMetadata,
    transaction: TransactionContext,
    actorId?: string | null,
  ): Promise<void>;
  updateFileProperties(
    id: string,
    properties: NonNullable<ProcessDocumentRecord['fileProperties']>,
    transaction: TransactionContext,
  ): Promise<void>;
  hasSharedDocuments(scope: DocumentScope, folderId: string | null, transaction?: TransactionContext): Promise<boolean>;
  deleteFolder(id: string, transaction?: TransactionContext): Promise<void>;
  deleteDocument(id: string, transaction?: TransactionContext): Promise<void>;
  deleteDocumentsByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>,
    transaction?: TransactionContext,
  ): Promise<void>;
  deleteFoldersByOwner(
    owner: Extract<DocumentScope, { mode: 'shipment' | 'run' | 'cargo' }>,
    transaction?: TransactionContext,
  ): Promise<void>;
  attachDraftToShipment(
    draftToken: string,
    shipmentId: string,
    transaction?: TransactionContext,
    actorId?: string | null,
  ): Promise<void>;
}
