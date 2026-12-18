/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomBytes } from 'node:crypto';
import type { ArchiveNode, ArchiveTarget } from '../../../contracts/documentArchive';
import type { DocumentActor } from '../../application/ports/ProcessDocumentsRepository';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';

export function downloadIdentity(actor: DocumentActor) {
  return JSON.stringify([actor.userId, actor.isRoot, [...(actor.roles ?? [])].sort()]);
}

interface Review {
  owner: string;
  path: string[];
  tree: ArchiveNode;
  expires: number;
  count: number;
}

// Metadata only. Never cache file streams, authorization contexts or the functions that open documents.
export class ArchiveReviews {
  private readonly items = new Map<string, Review>();
  private count = 0;
  private readonly budget = 200000;
  private readonly ttl = 5 * 60 * 1000;

  clear() {
    this.items.clear();
    this.count = 0;
  }

  private remove(id: string) {
    this.count -= this.items.get(id)?.count ?? 0;
    this.items.delete(id);
  }

  save(actor: DocumentActor, path: string[], tree: ArchiveNode) {
    let count = 0;
    function visit(node: ArchiveNode) {
      count++;
      node.children?.forEach(visit);
    }
    visit(tree);
    // Larger reviews still work via stateless pagination and a fresh catalogue check.
    if (count > this.budget) return;
    for (const [id, entry] of this.items) {
      if (entry.expires <= Date.now() || this.count + count > this.budget) this.remove(id);
    }
    const key = randomBytes(16).toString('base64url');
    this.items.set(key, { owner: downloadIdentity(actor), path, tree, count, expires: Date.now() + this.ttl });
    this.count += count;
    setTimeout(() => this.remove(key), this.ttl).unref();
    return key;
  }

  find(actor: DocumentActor, { path, snapshot }: ArchiveTarget, exact = false): ArchiveNode | undefined {
    if (!snapshot) return;
    const review = this.items.get(snapshot);
    if (!review || review.expires <= Date.now()) return;
    if (
      review.owner !== downloadIdentity(actor) ||
      review.path.some((key, i) => path[i] !== key) ||
      (exact && path.length !== review.path.length)
    ) {
      throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к списку документов.');
    }
    let tree = review.tree;
    for (const key of path.slice(review.path.length)) {
      const child = tree.children?.find((node) => node.kind === 'folder' && node.folderKey === key);
      if (!child) throw new ProcessDocumentsError('FOLDER_NOT_FOUND', 'Папка не найдена.');
      tree = child;
    }
    return tree;
  }
}
