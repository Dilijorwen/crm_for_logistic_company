/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export interface SharedDocumentFile {
  identity?: string;
  title: string;
  size: number;
  updatedAt: Date;
  mimeType: string;
}

export interface SharedFileVersion {
  size: number;
  modified: number;
  identity: string;
}

export type SharedFileRollback = (() => Promise<void>) & { readonly version?: SharedFileVersion };

export interface SharedEntryChange {
  readonly recoveryId?: string;
  readonly updatedAt?: Date;
  rollback(): Promise<void>;
  commit(): Promise<void>;
}

export type CanCreateFolder = (firstMissingSegment: number) => Promise<boolean>;
export type RegisterFolderRollback = (cleanup: () => Promise<void>) => void;

export interface DocumentShare {
  list(folder: readonly string[]): Promise<{ exists: boolean; files: SharedDocumentFile[]; present: string[] }>;
  ensureFolder(
    folder: readonly string[],
    canCreate: CanCreateFolder,
    onRollback?: RegisterFolderRollback,
  ): Promise<boolean>;
  store(path: readonly string[], source: string, canCreate: CanCreateFolder): Promise<SharedFileRollback>;
  fileVersion(path: readonly string[]): Promise<SharedFileVersion>;
  open(
    path: readonly string[],
    expected?: { size: number; modified: number; identity?: string },
  ): Promise<{ content: unknown; size: number }>;
  rename(path: readonly string[], title: string, kind: 'file' | 'folder'): Promise<SharedEntryChange | null>;
  folderVersion(path: readonly string[]): Promise<string | null>;
  remove(
    path: readonly string[],
    kind: 'file' | 'folder',
    knownPaths?: ReadonlySet<string>,
    expected?: { size: number; modified: number; identity?: string },
    verifyFolder?: (version: string | null) => void,
  ): Promise<SharedEntryChange | null>;
}

const storagePrefix = 'smb:';

export function sharedDocumentKey(documentId: string): string {
  return storagePrefix + documentId;
}

export function isSharedDocumentKey(key: string): boolean {
  return key.startsWith(storagePrefix);
}
