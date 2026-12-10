/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export interface SharedDocumentFile {
  title: string;
  size: number;
  updatedAt: Date;
  mimeType: string;
}

export interface SharedEntryChange {
  rollback(): Promise<void>;
  commit(): Promise<void>;
}

export interface DocumentShare {
  list(folder: readonly string[]): Promise<{ exists: boolean; files: SharedDocumentFile[]; present: string[] }>;
  ensureFolder(folder: readonly string[]): Promise<void>;
  store(path: readonly string[], source: string): Promise<() => Promise<void>>;
  open(path: readonly string[]): Promise<{ content: unknown; size: number }>;
  rename(path: readonly string[], title: string, kind: 'file' | 'folder'): Promise<SharedEntryChange | null>;
  remove(
    path: readonly string[],
    kind: 'file' | 'folder',
    knownPaths?: ReadonlySet<string>,
  ): Promise<SharedEntryChange | null>;
}

const storagePrefix = 'smb:';

export function sharedDocumentKey(documentId: string): string {
  return storagePrefix + documentId;
}

export function isSharedDocumentKey(key: string): boolean {
  return key.startsWith(storagePrefix);
}
