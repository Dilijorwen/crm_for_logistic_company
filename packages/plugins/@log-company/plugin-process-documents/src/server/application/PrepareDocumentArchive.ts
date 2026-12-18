/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  archivePageSize,
  archiveTotals,
  type ArchiveContents,
  type ArchiveNode,
  type ArchiveTotals,
} from '../../contracts/documentArchive';
import { uniqueWindowsName } from '../domain/documents/DocumentName';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { ArchiveFile, ArchiveFolder } from './ReadDocumentArchive';

export interface ArchiveEntry {
  path: string;
  file?: ArchiveFile;
}

function staleSelection(): never {
  throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Содержимое папки изменилось. Обновите список файлов.');
}

function totals(node: ArchiveFolder, children: ArchiveNode[]): ArchiveTotals {
  if (!children.length) return archiveTotals(node);
  const sum = { available: 0, files: 0, bytes: 0, unknownSizes: 0, blocked: 0 };
  for (const child of children) {
    const value = archiveTotals(child);
    sum.available += value.available;
    sum.files += value.files;
    sum.bytes += value.bytes;
    sum.unknownSizes += value.unknownSizes;
    sum.blocked += value.blocked;
  }
  return sum;
}

export class PrepareDocumentArchive {
  constructor(private readonly key: (id: string) => string) {}

  private filename(root: Pick<ArchiveFolder, 'title'>) {
    return uniqueWindowsName(root.title.trimEnd().replace(/^\.{2,}/, '_') + '.zip', true, new Map());
  }

  // Bind a branch selection to the exact visible contents, including unloaded pages.
  private keys(root: ArchiveFolder) {
    const keys = new Map<ArchiveFile | ArchiveFolder, string>();
    const visit = (node: ArchiveFile | ArchiveFolder): string => {
      const children =
        node.kind === 'folder'
          ? node.children.map((child) => visit(child) + Number(child.canDownload)).sort()
          : undefined;
      const key = this.key(
        JSON.stringify([node.id, node.title, node.size, node.kind === 'file' ? node.version : null, children]),
      );
      keys.set(node, key);
      return key;
    };
    visit(root);
    return (node: ArchiveFile | ArchiveFolder) => keys.get(node) ?? staleSelection();
  }

  snapshot(root: ArchiveFolder): ArchiveNode {
    const key = this.keys(root);
    const project = (node: ArchiveFile | ArchiveFolder): ArchiveNode => {
      const common = {
        id: key(node),
        title: node.title,
        canDownload: node.canDownload,
        ...(node.empty && { empty: true }),
        ...(node.unavailable && { unavailable: true }),
      };
      if (node.kind === 'file') return { ...common, kind: 'file', size: node.size };
      const children = node.children.map(project);
      return {
        ...common,
        kind: 'folder',
        folderKey: node.folderKey,
        totals: totals(node, children),
        children,
      };
    };
    return project(root);
  }

  describe(root: ArchiveFolder, offset = 0): ArchiveContents {
    return this.page(this.snapshot(root), offset);
  }

  page(root: ArchiveNode, offset = 0): ArchiveContents {
    if (!root.children || offset > root.children.length) staleSelection();
    let remaining = archivePageSize;
    const project = (node: ArchiveNode): ArchiveNode => {
      if (!node.children) return node;
      const start = node === root ? offset : 0;
      const count =
        node === root
          ? Math.min(remaining, node.children.length - start)
          : node.children.length <= remaining
            ? node.children.length
            : 0;
      remaining -= count;
      const children = node.children.slice(start, start + count).map(project);
      return {
        ...node,
        children,
        ...(start + count < node.children.length && { next: start + count }),
      };
    };
    return { root: project(root), filename: this.filename(root) };
  }

  // When the catalogue changed after the review, only take unchanged, still permitted
  // leaves from the user's original selection. A newly added file is never implicit.
  reconcile(root: ArchiveFolder, snapshot: ArchiveNode, selected: string[], excluded: string[], rootId?: string) {
    if (snapshot.id !== rootId) staleSelection();
    const include = new Set(selected);
    const omit = new Set(excluded);
    const wanted = new Set<string>();
    const collect = (node: ArchiveNode, inherited: boolean) => {
      const explicit = include.delete(node.id);
      if (explicit && !node.canDownload) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права на скачивание выбранных документов.');
      }
      const checked = explicit || (inherited && !omit.delete(node.id));
      if (node.kind === 'file' && node.canDownload && checked) wanted.add(node.id);
      node.children?.forEach((child) => collect(child, checked));
    };
    collect(snapshot, false);
    if (include.size || omit.size || !wanted.size) staleSelection();
    const key = this.keys(root);
    const retained: string[] = [];
    function inspect(node: ArchiveFolder | ArchiveFile) {
      if (node.kind === 'folder') node.children.forEach(inspect);
      else if (node.canDownload && wanted.has(key(node))) retained.push(key(node));
    }
    inspect(root);
    if (!retained.length && !root.canDownload && !root.empty)
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права на скачивание выбранных документов.');
    if (!retained.length) staleSelection();
    return { ...this.select(root, retained, [], undefined, key), skipped: wanted.size - retained.length };
  }

  select(root: ArchiveFolder, selected: string[], excluded: string[] = [], rootId?: string, key = this.keys(root)) {
    if (rootId && !root.canDownload && !root.empty) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права на скачивание выбранных документов.');
    }
    if (rootId && key(root) !== rootId) staleSelection();
    const include = new Set(selected);
    const omit = new Set(excluded);
    const entries: ArchiveEntry[] = [];
    const visit = (
      node: ArchiveFolder | ArchiveFile,
      parent: string,
      names: Map<string, number>,
      inherited: boolean,
    ) => {
      const id = key(node);
      const explicit = include.delete(id);
      if (explicit && !node.canDownload) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права на скачивание выбранных документов.');
      }
      const checked = explicit || (inherited && !omit.delete(id));
      const path = parent + uniqueWindowsName(node.title.replace(/^\.{2,}/, '_'), node.kind === 'file', names);
      if (node.kind === 'folder' && node.children.length) {
        // Old clients submit leaf IDs only and must never accidentally select an entire branch.
        if (explicit && !rootId) staleSelection();
        const used = new Map<string, number>();
        for (const child of node.children) visit(child, path + '/', used, checked);
      } else if (node.kind === 'file' && checked && node.canDownload) {
        entries.push({ path, file: node });
      }
    };
    visit(root, '', new Map(), false);
    if (include.size || omit.size || !entries.length) staleSelection();
    return { filename: this.filename(root), entries };
  }
}
