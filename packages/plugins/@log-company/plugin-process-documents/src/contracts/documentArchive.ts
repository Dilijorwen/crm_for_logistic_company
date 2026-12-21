/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export interface ArchiveTarget {
  path: string[];
  offset?: number;
  snapshot?: string;
}

export interface DownloadProgress {
  status: 'pending' | 'started' | 'done' | 'failed';
  skipped: number;
  message?: string;
}

export interface ArchiveTotals {
  available: number;
  blocked: number;
  files: number;
  bytes: number;
  unknownSizes: number;
}

export interface ArchiveNode {
  id: string;
  title: string;
  kind: 'file' | 'folder';
  canDownload: boolean;
  empty?: boolean;
  unavailable?: boolean;
  size?: number;
  children?: ArchiveNode[];
  totals?: ArchiveTotals;
  folderKey?: string;
  next?: number;
}

export interface ArchiveContents {
  snapshot?: string;
  root: ArchiveNode;
  filename: string;
}

export interface ArchiveDownloadRequest extends ArchiveTarget {
  selected: string[];
  excluded?: string[];
  rootId?: string;
}

export const archivePageSize = 100;
export const maxArchiveDepth = 64;

export function archiveTotals(node: ArchiveNode): ArchiveTotals {
  if (node.totals) return node.totals;
  const file = node.kind === 'file' && node.canDownload;
  return {
    available: Number(file),
    files: Number(file),
    bytes: file ? node.size ?? 0 : 0,
    unknownSizes: Number(file && node.size == null),
    blocked: Number(!node.canDownload && !node.empty),
  };
}
