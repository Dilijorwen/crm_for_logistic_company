/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { CatalogFolder, CatalogItem } from '../../contracts/documentCatalog';
import { contractStatusSection, type SectionPermissions } from '../../contracts/processDocuments';
import type { FolderSizeReader } from './ports/FolderSizeReader';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';
import type { ReadFolderSizes } from './ReadFolderSizes';

export class ReadCatalogFolderSizes {
  constructor(
    private readonly sizes: Pick<ReadFolderSizes, 'batch'>,
    private readonly reader: Pick<FolderSizeReader, 'attachments'>,
    private readonly sections: (companyId: string, actor: DocumentActor) => Promise<SectionPermissions>,
  ) {}

  async company(companyId: string, actor: DocumentActor) {
    const { sections } = await this.sections(companyId, actor);
    const result: Record<string, number> = {};
    if (sections.contracts) {
      const contracts = (await this.reader.attachments(companyId, 'contracts')).filter(
        ({ active }) => sections[contractStatusSection(active)] !== false,
      );
      const agreements = await this.sizes.batch(
        {
          mode: 'company',
          companyId,
          areas: contracts.map(({ id }) => 'contract:' + id),
        },
        actor,
      );
      if (sections.contractsActive !== false) result['contractStatus:true'] = 0;
      if (sections.contractsInactive !== false) result['contractStatus:false'] = 0;
      for (const { id, active, bytes } of contracts) {
        const extra = agreements.get('contract:' + id)?.bytes ?? 0;
        result['agreements:' + id] = extra;
        result['contract:' + id] = bytes + extra;
        result['contractStatus:' + active] += bytes + extra;
      }
      result['contracts:' + companyId] = (result['contractStatus:true'] ?? 0) + (result['contractStatus:false'] ?? 0);
    }
    if (sections.permits) {
      const attached = await this.reader.attachments(companyId, 'permit_documents');
      const legacy = await this.sizes.batch({ mode: 'company', companyId, areas: ['permits'] }, actor);
      let total = legacy.get('permits')?.bytes ?? 0;
      for (const { id, bytes, permitSection } of attached) {
        if (permitSection && sections[permitSection] === false) continue;
        result['permit:' + id] = bytes;
        total += bytes;
      }
      result['permits:' + companyId] = total;
    }
    return result;
  }

  async owners(mode: 'run' | 'shipment', rows: CatalogItem[], actor: DocumentActor, companyId?: string) {
    if (!rows.length) return;
    const ids = [...new Set(rows.map(({ id }) => String(id)))];
    const totals = await this.sizes.batch({ mode, ids }, actor, companyId);
    for (const row of rows) row.file_size = totals.get(String(row.id))?.bytes ?? 0;
  }

  async groups(folders: CatalogFolder[], actor: DocumentActor, companyId?: string) {
    const entries = [...folders];
    for (const folder of entries) entries.push(...(folder.children ?? []));
    await this.owners(
      'run',
      entries.flatMap((entry) => entry.items ?? []),
      actor,
      companyId,
    );
    await this.owners(
      'shipment',
      entries.flatMap((entry) => [...(entry.cards ?? []), ...(entry.items ?? []).flatMap((run) => run.cards ?? [])]),
      actor,
    );
    const add = (group: CatalogFolder): number => {
      let total = 0;
      const cards = new Set<string>();
      for (const run of group.items ?? []) {
        total += run.file_size ?? 0;
        for (const card of run.cards ?? []) {
          const size = card.file_size ?? 0;
          run.file_size = (run.file_size ?? 0) + size;
          if (!cards.has(String(card.id))) total += size;
          cards.add(String(card.id));
        }
      }
      for (const item of group.cards ?? []) total += item.file_size ?? 0;
      for (const child of group.children ?? []) total += add(child);
      group.file_size = total;
      return total;
    };
    folders.forEach(add);
    return folders;
  }
}
