/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { runCatalogTitle } from '../../../contracts/catalogFolders';
import { contractAreaId, documentRecordId, isCompanyDocumentArea } from '../../../contracts/processDocuments';
import type { AccessJournalCatalog, JournalFolder } from '../../application/ReadDocumentAccessJournal';
import { folderPatternOwner } from '../../domain/documents/FolderPattern';
import { readProcessRows } from './readProcessRows';

type Origin = Pick<JournalFolder, 'owner' | 'ownerId'> & { companyId?: string };

function origin(row: Model): Origin | undefined {
  const cargo = documentRecordId(row.get('cargo_order_id'));
  if (cargo) return { owner: 'cargo', ownerId: cargo };
  const shipment = documentRecordId(row.get('shipment_id'));
  if (shipment) return { owner: 'shipment', ownerId: shipment };
  const run = documentRecordId(row.get('transport_run_id'));
  if (run) return { owner: 'run', ownerId: run };
  const companyId = documentRecordId(row.get('company_id'));
  const companyArea: unknown = row.get('company_area') ?? undefined;
  if (!companyId) return;
  if (companyArea === undefined) return { owner: 'corporate', ownerId: companyId, companyId };
  if (!isCompanyDocumentArea(companyArea)) return;
  return {
    owner: folderPatternOwner({ mode: 'company', companyId, companyArea }),
    ownerId: contractAreaId(companyArea) ?? companyId,
    companyId,
  };
}

function relatedIds(links: unknown, field: string): string[] {
  const rows: unknown[] = Array.isArray(links) ? links : [links];
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = documentRecordId((row as Record<string, unknown>)[field]);
    if (id) ids.add(id);
  }
  return [...ids];
}

const relations = {
  run: {
    collection: 'transport_runs',
    fields: ['id', 'run_number'],
    appends: ['shipments.company_id', 'vehicle.registration_number'],
  },
  shipment: { collection: 'shipments', fields: ['id', 'shipment_number', 'company_id'], appends: [] },
  contract: { collection: 'contracts', fields: ['id', 'name', 'is_active'], appends: ['importers.id'] },
  cargo: { collection: 'cargo_orders', fields: ['id'], appends: ['shipment.company_id'] },
};

function describe({ owner, ownerId, companyId }: Origin, record?: Record<string, unknown>) {
  if (companyId) {
    if (owner !== 'contract') return { ownerTitle: '', companyIds: [companyId] };
    if (!record || !relatedIds(record.importers, 'id').includes(companyId)) return;
    return {
      ownerTitle: 'Контракт №' + (record.name ?? ownerId),
      companyIds: [companyId],
      contractActive: record.is_active === true,
    };
  }
  if (!record) return;
  if (owner === 'run') {
    return { ownerTitle: runCatalogTitle(record), companyIds: relatedIds(record.shipments, 'company_id') };
  }
  if (owner === 'shipment') {
    return {
      ownerTitle: 'Поставка №' + (record.shipment_number ?? ownerId),
      companyIds: relatedIds(record, 'company_id'),
    };
  }
  return { ownerTitle: 'КГ-' + ownerId, companyIds: relatedIds(record.shipment, 'company_id') };
}

export class NocoBaseAccessJournalCatalog implements AccessJournalCatalog {
  constructor(private readonly plugin: Plugin) {}

  processRows() {
    return readProcessRows(this.plugin.db, {});
  }

  async companies() {
    const rows: Model[] = await this.plugin.db.getRepository('our_companies').find({
      fields: ['id', 'name'],
      sort: ['name', 'id'],
    });
    return rows.map((row) => ({ id: String(row.get('id')), title: String(row.get('name') ?? row.get('id')) }));
  }

  async folders(): Promise<JournalFolder[]> {
    const rows = await this.plugin.db.getCollection('process_document_folders').model.findAll({
      where: { draft_token: null },
      attributes: [
        'id',
        'title',
        'parent_folder_id',
        'company_id',
        'company_area',
        'shipment_id',
        'transport_run_id',
        'cargo_order_id',
        'access_grants',
      ],
      order: [['id', 'ASC']],
    });
    const targets = rows.flatMap((row) => {
      const source = origin(row);
      return source ? [{ row, source }] : [];
    });
    const records = new Map<string, Record<string, unknown>>();
    // Load only owners referenced by folders. No document, attachment or storage operations are needed.
    for (const [owner, { collection, fields, appends }] of Object.entries(relations)) {
      const ids = [
        ...new Set(targets.filter(({ source }) => source.owner === owner).map(({ source }) => source.ownerId)),
      ];
      if (!ids.length || !this.plugin.db.getCollection(collection)) continue;
      const owners: Model[] = await this.plugin.db.getRepository(collection).find({
        filter: { id: { $in: ids } },
        fields,
        appends,
      });
      for (const row of owners) records.set(owner + ':' + row.get('id'), row.get({ plain: true }));
    }

    return targets.flatMap(({ row, source }) => {
      const { owner, ownerId } = source;
      const link = describe(source, records.get(owner + ':' + ownerId));
      if (!link) return [];
      return [
        {
          owner,
          ownerId,
          ...link,
          id: String(row.get('id')),
          title: String(row.get('title')),
          parentId: documentRecordId(row.get('parent_folder_id')) ?? null,
          grants: row.get('access_grants') ?? null,
        },
      ];
    });
  }
}
