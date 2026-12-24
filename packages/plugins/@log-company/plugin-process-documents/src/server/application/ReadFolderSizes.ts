/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  companyRequestFolderTypes,
  isCompanyRequestFolder,
  isCompanyDocumentArea,
} from '../../contracts/processDocuments';
import type { CatalogItem } from '../../contracts/documentCatalog';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentScope } from '../domain/documents/DocumentScope';
import { allowsFolderOperation } from '../domain/documents/FolderAccess';
import { folderPatternKey } from '../domain/documents/FolderPattern';
import type { DocumentScopeService } from './DocumentScopeService';
import type { FolderPatternReader } from './ports/FolderPatternReader';
import type { FolderBytes, FolderSizeReader, SizeGroup } from './ports/FolderSizeReader';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

function scopeOf(group: SizeGroup, id: string): DocumentScope {
  switch (group.mode) {
    case 'run':
      return { mode: 'run', runId: id };
    case 'shipment':
      return { mode: 'shipment', shipmentId: id };
    case 'cargo':
      return { mode: 'cargo', cargoOrderId: id };
    case 'draft':
      return group;
    case 'company':
      if (!id) return { mode: 'company', companyId: group.companyId };
      if (!isCompanyDocumentArea(id))
        throw new ProcessDocumentsError('INVALID_DOCUMENT_SCOPE', 'Неизвестный раздел компании.');
      return { mode: 'company', companyId: group.companyId, companyArea: id };
  }
}

function selection(scope: DocumentScope): [SizeGroup, string] {
  switch (scope.mode) {
    case 'run':
      return [{ mode: 'run', ids: [scope.runId] }, scope.runId];
    case 'shipment':
      return [{ mode: 'shipment', ids: [scope.shipmentId] }, scope.shipmentId];
    case 'cargo':
      return [{ mode: 'cargo', ids: [scope.cargoOrderId] }, scope.cargoOrderId];
    case 'draft':
      return [scope, scope.draftToken];
    case 'company':
      return [
        { mode: 'company', companyId: scope.companyId, areas: [scope.companyArea ?? ''] },
        scope.companyArea ?? '',
      ];
  }
}

interface Totals {
  bytes: number;
  folders: Map<string, number>;
  orders: Map<string, number>;
}

function emptyTotals(): Totals {
  return { bytes: 0, folders: new Map(), orders: new Map() };
}

// The listing/catalogue has already selected readable owners. Never accept a raw list of IDs from a client.
export class ReadFolderSizes {
  constructor(
    private readonly reader: FolderSizeReader,
    private readonly scopes: Pick<DocumentScopeService, 'folderActors' | 'allowsCompanyFolderSection' | 'resolve'>,
    private readonly patterns: FolderPatternReader,
    private readonly orders: (id: string, actor: DocumentActor) => Promise<CatalogItem[]>,
  ) {}

  async listing(scope: DocumentScope, actor: DocumentActor, runCompanyId?: string | null) {
    const [group, owner] = selection(scope);
    return (await this.batch(group, actor, runCompanyId)).get(owner) ?? emptyTotals();
  }

  async batch(group: SizeGroup, actor: DocumentActor, runCompanyId?: string | null) {
    const rows = await this.reader.read(group);
    const totals = new Map<string, Totals>();
    type Folder = FolderBytes & { id: string; total: Totals };
    const children = new Map<string | null, Folder[]>();
    for (const row of rows) {
      const total = totals.get(row.owner) ?? emptyTotals();
      totals.set(row.owner, total);
      if (!row.id) {
        total.bytes = row.bytes;
        continue;
      }
      const siblings = children.get(row.parent) ?? [];
      siblings.push({ ...row, id: row.id, total });
      children.set(row.parent, siblings);
    }
    const cargoParents = new Set(
      group.mode === 'shipment'
        ? await this.reader.shipmentsWithCargo(
            (children.get(null) ?? []).filter((row) => row.title === 'Карго').map((row) => row.owner),
          )
        : [],
    );
    // Traverse only connected folders. Reversing this order later adds each subtotal to its parent once.
    const ordered = (children.get(null) ?? []).map((row) => ({ row, path: [row.title] }));
    for (const { row, path } of ordered) {
      for (const child of children.get(row.id) ?? []) {
        if (child.owner === row.owner) ordered.push({ row: child, path: [...path, child.title] });
      }
    }
    const keys = actor.isRoot ? [] : ordered.map(({ row, path }) => folderPatternKey(scopeOf(group, row.owner), path));
    const rules = keys.length ? await this.patterns.readPatterns([...new Set(keys)]) : undefined;
    const actors = new Map<string, DocumentActor[]>();
    const owners = new Map<string, DocumentActor[]>();
    for (const [index, { row, path }] of ordered.entries()) {
      const { id, total } = row;
      const scope = scopeOf(group, row.owner);
      if (!owners.has(row.owner)) {
        owners.set(row.owner, await this.scopes.folderActors(null, scope, 'read', actor, undefined, runCompanyId));
      }
      const parent = row.parent ? actors.get(row.parent) : owners.get(row.owner);
      if (!parent?.length) continue;
      const pattern = rules?.get(keys[index]);
      const allowed: DocumentActor[] = [];
      for (const role of parent) {
        if (
          !allowsFolderOperation(row.grants, 'read', role) ||
          (pattern && !allowsFolderOperation({ rules: pattern }, 'read', role))
        )
          continue;
        if (scope.mode === 'company' && scope.companyArea === 'company' && isCompanyRequestFolder(path[0])) {
          const section =
            path.length === 1
              ? 'requests'
              : path.length === 2 && row.title === companyRequestFolderTypes.our_companies
                ? 'corporate'
                : undefined;
          if (section && !(await this.scopes.allowsCompanyFolderSection(scope, section, 'read', role))) continue;
        }
        allowed.push(role);
      }
      if (!allowed.length) continue;
      actors.set(id, allowed);
      let bytes = row.bytes;
      if (!row.parent && row.title === 'Карго' && cargoParents.has(row.owner)) {
        total.orders = await this.orderSizes(row.owner, actor);
        for (const size of total.orders.values()) bytes += size;
      }
      total.folders.set(id, bytes);
    }
    for (const { row } of ordered.reverse()) {
      const { total } = row;
      const bytes = total.folders.get(row.id);
      if (bytes == null) continue;
      if (row.parent) total.folders.set(row.parent, (total.folders.get(row.parent) ?? 0) + bytes);
      else total.bytes += bytes;
    }
    return totals;
  }

  private async orderSizes(shipmentId: string, actor: DocumentActor) {
    const ids: string[] = [];
    for (const order of await this.orders(shipmentId, actor)) {
      const cargoOrderId = String(order.id);
      try {
        await this.scopes.resolve({ cargoOrderId, actor, operation: 'read', shipmentId: null, draftToken: null });
        ids.push(cargoOrderId);
      } catch (error) {
        if (
          !(error instanceof ProcessDocumentsError) ||
          !['DOCUMENT_ACCESS_DENIED', 'OWNER_NOT_FOUND'].includes(error.code)
        )
          throw error;
      }
    }
    const orders = await this.batch({ mode: 'cargo', ids }, actor);
    return new Map([...orders].map(([id, total]) => ['order:' + id, total.bytes]));
  }
}
