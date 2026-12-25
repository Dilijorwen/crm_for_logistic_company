/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Model } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import type { FolderBytes, FolderSizeReader, SizeGroup } from '../../application/ports/FolderSizeReader';
import { permitSection } from '../../application/ReadPermitCatalog';
import { permitWorkspaceFields } from './NocoBasePermitCatalog';

function selection(group: SizeGroup) {
  if (group.mode === 'company') {
    const owner = "coalesce(company_area, '')";
    return {
      owner,
      filter: 'company_id = :companyId and transport_run_id is null and ' + owner + ' in (:areas)',
      replacements: { companyId: group.companyId, areas: group.areas },
    };
  }
  if (group.mode === 'draft') {
    return {
      owner: 'draft_token',
      filter: 'shipment_id is null and draft_token = :token',
      replacements: { token: group.draftToken },
    };
  }
  const owner = { shipment: 'shipment_id', run: 'transport_run_id', cargo: 'cargo_order_id' }[group.mode];
  return { owner, filter: owner + ' in (:ids)', replacements: { ids: group.ids } };
}

export class NocoBaseFolderSizeReader implements FolderSizeReader {
  constructor(private readonly db: Database) {}

  async read(group: SizeGroup) {
    if (('ids' in group && !group.ids.length) || ('areas' in group && !group.areas.length)) return [];
    const { owner, filter, replacements } = selection(group);
    // Aggregate before joining folders: many documents can share a single parent.
    return this.db.sequelize.query<FolderBytes>(
      `with totals as (
         select (${owner})::text as owner, folder_id, sum(file_size)::double precision as bytes
           from process_documents where ${filter} group by 1, folder_id
       ), folders as (
         select (${owner})::text as owner, id, parent_folder_id, title, access_grants
           from process_document_folders where ${filter}
       )
       select f.owner, f.id::text, f.parent_folder_id::text as parent, f.title, f.access_grants as grants,
              coalesce(t.bytes, 0) as bytes
         from folders f left join totals t on t.owner = f.owner and t.folder_id = f.id
       union all
       select owner, null, null, '', null, bytes from totals where folder_id is null`,
      { replacements, type: QueryTypes.SELECT },
    );
  }

  async shipmentsWithCargo(ids: string[]) {
    if (!ids.length || !this.db.getCollection('cargo_orders')) return [];
    const rows = await this.db.sequelize.query<{ id: string }>(
      `select distinct o.shipment_id::text as id from cargo_orders o
       join process_documents d on d.cargo_order_id = o.id where o.shipment_id in (:ids)`,
      { replacements: { ids }, type: QueryTypes.SELECT },
    );
    return rows.map(({ id }) => id);
  }

  async attachments(companyId: string, collection: 'contracts' | 'permit_documents') {
    if (!this.db.getCollection(collection)?.getField('documents')) return [];
    const contracts = collection === 'contracts';
    const rows: Model[] = await this.db.getRepository(collection).find({
      fields: contracts ? ['id', 'is_active'] : ['id', ...permitWorkspaceFields(this.db)],
      appends: ['documents.id', 'documents.size'],
      filter: contracts ? { 'importers.id': companyId } : { company_id: companyId },
    });
    return rows.map((row) => {
      const { documents } = row.get({ plain: true });
      const files: { id: string | number; size?: number | string }[] = documents ?? [];
      const sizes = new Map(files.map((file) => [String(file.id), Number(file.size ?? 0)]));
      return {
        id: String(row.get('id')),
        active: row.get('is_active') === true,
        ...(!contracts && { permitSection: permitSection(row.get('workspace_section'), row.get('status')) }),
        bytes: [...sizes.values()].reduce((sum, size) => sum + size, 0),
      };
    });
  }
}
