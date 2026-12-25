/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { expect, it, vi } from 'vitest';
import { NocoBaseAccessJournalCatalog } from '../NocoBaseAccessJournalCatalog';

function model(values: Record<string, unknown>) {
  return { get: (field: unknown) => (typeof field === 'string' ? values[field] : values) };
}

it('показывает владельца и компании для общего рейса, поставки, контракта и карго без чтения файлов', async () => {
  const grants = { rules: [{ kind: 'user', subject: '11', rights: { read: false } }] };
  const rows = [
    { id: 1, title: 'Архив', company_id: 1, company_area: 'company', access_grants: grants },
    { id: 2, title: 'Архив', transport_run_id: 3 },
    { id: 3, title: 'Архив', shipment_id: 4 },
    { id: 4, title: 'Архив', company_id: 1, company_area: 'contract:5' },
    { id: 5, title: 'Архив', company_id: 2, company_area: 'contract:5' },
    { id: 6, title: 'Архив', cargo_order_id: 6 },
    { id: 7, title: 'Старый процесс' },
    { id: 8, title: 'Копии', transport_run_id: 3, parent_folder_id: 2 },
  ];
  const sources: Record<string, object[]> = {
    our_companies: [
      { id: 1, name: 'Альфа' },
      { id: 2, name: 'Бета' },
    ],
    transport_runs: [
      {
        id: 3,
        run_number: 8,
        vehicle: { registration_number: 'С001' },
        shipments: [{ company_id: 2 }, { company_id: 1 }, { company_id: 2 }],
      },
    ],
    shipments: [{ id: 4, shipment_number: '4200', company_id: 2 }],
    contracts: [{ id: 5, name: 'А-1', is_active: true, importers: [{ id: 1 }] }],
    cargo_orders: [{ id: 6, shipment: { company_id: 1 } }],
  };
  const findAll = vi.fn(async () => rows.map(model));
  const getRepository = vi.fn((name: string) => ({ find: async () => sources[name].map((row) => model({ ...row })) }));
  const plugin = { db: { getCollection: () => ({ model: { findAll } }), getRepository } } as unknown as Plugin;
  const catalog = new NocoBaseAccessJournalCatalog(plugin);
  expect(await catalog.companies()).toEqual([
    { id: '1', title: 'Альфа' },
    { id: '2', title: 'Бета' },
  ]);
  expect(await catalog.folders()).toMatchObject([
    { id: '1', grants, owner: 'company', companyIds: ['1'] },
    { id: '2', owner: 'run', companyIds: ['2', '1'], ownerTitle: 'ТС №8 - С001' },
    { id: '3', owner: 'shipment', companyIds: ['2'], ownerTitle: 'Поставка №4200' },
    { id: '4', owner: 'contract', companyIds: ['1'], ownerTitle: 'Контракт №А-1', contractActive: true },
    { id: '6', owner: 'cargo', companyIds: ['1'], ownerTitle: 'КГ-6' },
    { id: '8', parentId: '2', owner: 'run', companyIds: ['2', '1'] },
  ]);
  expect(findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { draft_token: null } }));
  expect(getRepository.mock.calls.map(([name]) => name).sort()).toEqual(Object.keys(sources).sort());
});
