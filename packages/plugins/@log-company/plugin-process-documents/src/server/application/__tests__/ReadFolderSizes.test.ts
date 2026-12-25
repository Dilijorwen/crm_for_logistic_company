/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { DocumentAccessRule } from '../../../contracts/processDocuments';
import { folderPatternKey } from '../../domain/documents/FolderPattern';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type { FolderBytes, FolderSizeReader, SizeGroup } from '../ports/FolderSizeReader';
import { ReadFolderSizes } from '../ReadFolderSizes';
import { ReadCatalogFolderSizes } from '../ReadCatalogFolderSizes';

const actor = { userId: '4', roles: ['manager', 'observer'], isRoot: false, authorizationContext: {} };
const company = { mode: 'company', companyId: '10', companyArea: 'company' } as const;
const deny = (subject: string): DocumentAccessRule => ({ kind: 'role', subject, rights: { read: false } });
function entry(
  id: string | null,
  parent: string | null,
  bytes: number,
  overrides: Partial<FolderBytes> = {},
): FolderBytes {
  return { owner: 'company', id, parent, bytes, title: id ?? '', grants: null, ...overrides };
}

function setup(rows: FolderBytes[]) {
  const rules = new Map<string, DocumentAccessRule[]>();
  const reader: FolderSizeReader = {
    read: vi.fn(async (group: SizeGroup) =>
      rows.filter((row) =>
        'ids' in group ? group.ids.includes(row.owner) : group.mode === 'company' && group.areas.includes(row.owner),
      ),
    ),
    shipmentsWithCargo: async (ids) => ids,
    attachments: vi.fn(async (_id, collection) =>
      collection === 'contracts'
        ? [
            { id: '17', active: true, bytes: 1024 },
            { id: '18', active: false, bytes: 100 },
          ]
        : [{ id: '22', active: true, bytes: 33 }],
    ),
  };
  const sections = { company: true, corporate: false, requests: true, contracts: true, permits: true, ved: true };
  const sizes = new ReadFolderSizes(
    reader,
    {
      folderActors: async () => actor.roles.map((role) => ({ ...actor, roles: [role] })),
      allowsCompanyFolderSection: async (_scope, section) => sections[section],
      resolve: async ({ cargoOrderId }) => {
        if (cargoOrderId !== '24') throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа');
        return { mode: 'cargo', cargoOrderId };
      },
    },
    { readPatterns: async (keys) => new Map([...rules].filter(([key]) => keys.includes(key))) },
    async () => [
      { id: '24', title: 'Заказ' },
      { id: '25', title: 'Другой заказ' },
    ],
  );
  const catalog = new ReadCatalogFolderSizes(sizes, reader, async () => ({ sections, canManageAccess: false }));
  return { reader, sizes, catalog, rules, sections };
}

describe('Размер папки в CRM', () => {
  it('суммирует вложенные файлы независимо от порядка строк, исключает чужие и несвязанные папки', async () => {
    const large = 5 * 1024 ** 3;
    const { sizes } = setup([
      entry('3', '2', large),
      entry('1', null, 7),
      entry('2', '1', 300),
      entry(null, null, 25),
      entry('4', null, 0),
      entry('5', 'missing', 90),
      entry('6', '6', 40),
      entry('7', '1', 2, { owner: 'permits' }),
    ]);
    const result = await sizes.batch({ mode: 'company', companyId: '10', areas: ['company', 'permits'] }, actor);
    expect(result.get('company')?.bytes).toBe(large + 332);
    expect(Object.fromEntries(result.get('company')?.folders ?? [])).toEqual({
      '1': large + 307,
      '2': large + 300,
      '3': large,
      '4': 0,
    });
    expect(result.get('permits')?.bytes).toBe(0);
  });

  it('не складывает права разных ролей на общий путь и исключает закрытый раздел и его потомков', async () => {
    const { sizes, rules } = setup([
      entry('1', null, 7, { grants: { rules: [deny('observer')] } }),
      entry('2', '1', 40),
      entry('3', '2', 20),
      entry('4', null, 12, { title: 'По запросу' }),
      entry('5', '4', 10, { title: 'Учредительные документы' }),
      entry('6', '5', 5),
    ]);
    rules.set(folderPatternKey(company, ['1', '2']), [deny('manager')]);
    const totals = await sizes.listing(company, actor);
    expect(totals.bytes).toBe(19);
    expect(Object.fromEntries(totals.folders)).toEqual({ '1': 7, '4': 12 });
  });

  it('учитывает доступные заказы, рейсы и ДТ в размерах процесса и периода', async () => {
    const { catalog, sizes } = setup([
      entry('1', null, 7, { title: 'Карго', owner: '42' }),
      entry(null, null, 12, { owner: '42' }),
      entry(null, null, 11, { owner: '87' }),
      entry('4', null, 8, { owner: '24' }),
      entry(null, null, 40, { owner: '25' }),
    ]);
    const totals = await sizes.listing({ mode: 'shipment', shipmentId: '42' }, actor);
    expect(totals.folders.get('1')).toBe(15);
    expect(Object.fromEntries(totals.orders)).toEqual({ 'order:24': 8 });
    const result = await catalog.groups(
      [
        {
          id: '2026',
          title: '2026',
          children: [
            {
              id: 'p1',
              title: 'Процесс №1',
              items: [
                { id: '87', title: 'ТС', cards: [{ id: '42', title: 'ДТ' }] },
                { id: '88', title: 'ТС 2', cards: [{ id: '42', title: 'ДТ' }] },
              ],
            },
          ],
        },
      ],
      actor,
    );
    expect(result).toMatchObject([
      {
        file_size: 38,
        children: [
          {
            file_size: 38,
            items: [
              { file_size: 38, cards: [{ file_size: 27 }] },
              { file_size: 27, cards: [{ file_size: 27 }] },
            ],
          },
        ],
      },
    ]);
  });

  it('исключает договоры и соглашения закрытого статуса из суммарного размера и списка идентификаторов', async () => {
    const { catalog, reader, sections } = setup([
      entry(null, null, 200, { owner: 'contract:17' }),
      entry(null, null, 15, { owner: 'contract:18' }),
    ]);
    Object.assign(sections, { permits: false, contractsActive: false });
    expect(await catalog.company('10', actor)).toEqual({
      'contracts:10': 115,
      'contractStatus:false': 115,
      'contract:18': 115,
      'agreements:18': 15,
    });
    expect(reader.read).toHaveBeenCalledWith({ mode: 'company', companyId: '10', areas: ['contract:18'] });
  });

  it('учитывает приложения к контракту, разрешительные и их разделы только при наличии доступа', async () => {
    const { catalog, reader, sections } = setup([
      entry(null, null, 200, { owner: 'contract:17' }),
      entry('2', null, 10, { owner: 'permits' }),
    ]);
    sections.permits = false;
    const amounts = await catalog.company('10', actor);
    expect(amounts).toEqual({
      'contracts:10': 1324,
      'contractStatus:true': 1224,
      'contractStatus:false': 100,
      'contract:17': 1224,
      'contract:18': 100,
      'agreements:17': 200,
      'agreements:18': 0,
    });
    expect(reader.attachments).not.toHaveBeenCalledWith('10', 'permit_documents');
    sections.permits = true;
    sections.contracts = false;
    expect(await catalog.company('10', actor)).toEqual({ 'permits:10': 43, 'permit:22': 33 });
  });
});
