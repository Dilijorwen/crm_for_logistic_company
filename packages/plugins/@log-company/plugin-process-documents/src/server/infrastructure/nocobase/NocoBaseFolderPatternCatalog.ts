/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { isCompanyRequestFolder } from '../../../contracts/processDocuments';
import { runCatalogTitle } from '../../../contracts/catalogFolders';
import type { FolderPatternCatalog } from '../../application/ManageDocumentFolderPatterns';
import type { DocumentScope } from '../../domain/documents/DocumentScope';
import { folderPatternOwner, normalizeFolderPatternTitle } from '../../domain/documents/FolderPattern';

type Owner = ReturnType<typeof folderPatternOwner>;
type CatalogRow = { id: string; title: string; owner_id: string; parent_folder_id: string | null };
const ownerColumns: Record<Owner, { predicate: string; id: string }> = {
  run: { predicate: 'transport_run_id is not null', id: 'transport_run_id' },
  shipment: { predicate: 'shipment_id is not null', id: 'shipment_id' },
  cargo: { predicate: 'cargo_order_id is not null', id: 'cargo_order_id' },
  company: { predicate: "company_area = 'company' and company_id is not null", id: 'company_id' },
  corporate: { predicate: 'company_area is null and company_id is not null', id: 'company_id' },
  permits: { predicate: "company_area = 'permits' and company_id is not null", id: 'company_id' },
  contract: {
    predicate: "company_id is not null and company_area like 'contract:%'",
    id: 'substring(company_area from 10)',
  },
};

const owners: Record<Owner, [string, string, string]> = {
  company: ['our_companies', 'name', 'Компания'],
  corporate: ['our_companies', 'name', 'Компания'],
  permits: ['our_companies', 'name', 'Компания'],
  contract: ['contracts', 'name', 'Контракт'],
  run: ['transport_runs', 'run_number', 'Транспортное средство'],
  shipment: ['shipments', 'shipment_number', 'Поставка'],
  cargo: ['cargo_orders', 'id', 'Заказ карго'],
};

export class NocoBaseFolderPatternCatalog implements FolderPatternCatalog {
  constructor(private readonly plugin: Plugin) {}

  async companyRoots() {
    const distinct = new Map<string, { id: string; title: string }>();
    for (const { id, title } of await this.rows('company', null)) {
      const key = normalizeFolderPatternTitle(title);
      if (!isCompanyRequestFolder(title) && !distinct.has(key)) distinct.set(key, { id, title });
    }
    return [...distinct.values()].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  }

  async preview(scope: DocumentScope, path: readonly string[]) {
    const owner = folderPatternOwner(scope);
    let matches: CatalogRow[] = [];
    for (const [level, segment] of path.entries()) {
      if (level && !matches.length) break;
      const parents = level ? new Map(matches.map((row) => [row.id, row.owner_id])) : null;
      const rows = await this.rows(owner, parents && Array.from(parents.keys()));
      const name = normalizeFolderPatternTitle(segment);
      matches = rows.filter(
        (row) =>
          normalizeFolderPatternTitle(row.title) === name &&
          (!parents || (row.parent_folder_id && parents.get(row.parent_folder_id) === row.owner_id)),
      );
    }
    const examples = matches.slice(0, 5);
    const [collection, field, prefix] = owners[owner];
    const records: Array<{ get(field: string): unknown }> = examples.length
      ? await this.plugin.db.getRepository(collection).find({
          filter: { id: { $in: examples.map(({ owner_id }) => owner_id) } },
          fields: [...new Set(['id', field])],
        })
      : [];
    const names = new Map(records.map((row) => [String(row.get('id')), String(row.get(field) ?? '')]));
    return {
      matchCount: matches.length,
      matches: examples.map(({ owner_id }) => {
        if (owner === 'run') return [runCatalogTitle({ run_number: names.get(owner_id) }), ...path].join(' / ');
        const name = names.get(owner_id) || owner_id;
        const label = collection === 'our_companies' || collection === 'contracts' ? name : `${prefix} №${name}`;
        return [label, ...path].join(' / ');
      }),
    };
  }

  private async rows(owner: Owner, parents: string[] | null): Promise<CatalogRow[]> {
    const { id, predicate } = ownerColumns[owner];
    const [rows] = await this.plugin.db.sequelize.query(
      `select id::text, title, (${id})::text as owner_id, parent_folder_id::text
         from process_document_folders where ${predicate}
         and ${parents ? 'parent_folder_id in (:parents)' : 'parent_folder_id is null'}
         order by id`,
      { replacements: { parents } },
    );
    return rows as CatalogRow[];
  }
}
