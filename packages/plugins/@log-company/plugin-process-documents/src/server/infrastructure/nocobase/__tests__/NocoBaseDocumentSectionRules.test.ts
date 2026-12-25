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
import type { DocumentAccessRule } from '../../../../contracts/processDocuments';
import { NocoBaseDocumentSectionRules } from '../NocoBaseDocumentSectionRules';

it('выбирает ограничение ДТ по идентификатору найденной записи', async () => {
  const rules = [{ kind: 'role', subject: 'manager', rights: { read: false } }];
  const model = {
    findOne: async () => ({ id: 'vedTarget:shipment:7' }),
    findAll: async ({ where }: { where: { id: string[] } }) =>
      where.id.includes('vedTarget:shipment:7')
        ? [{ get: (name: string) => (name === 'id' ? 'vedTarget:shipment:7' : rules) }]
        : [],
  };
  const adapter = new NocoBaseDocumentSectionRules({
    db: {
      getCollection: () => ({ model }),
      sequelize: { query: async () => [{ processNumber: null, runId: null, shipmentId: '7' }] },
    },
  } as unknown as Plugin);
  const result = await adapter.vedRules({ shipmentId: '07' });
  expect(result?.links).toEqual([{ processNumber: null, runId: null, shipmentId: '7' }]);
  expect(result?.targets.get('shipment:7')).toEqual(rules);
});

it('независимо изменяет прежние правила для компаний и ВЭД без изменения исходных записей', async () => {
  const original: DocumentAccessRule[] = [{ kind: 'role', subject: 'manager', rights: { read: true } }];
  const denied: DocumentAccessRule[] = [{ kind: 'role', subject: 'manager', rights: { read: false } }];
  const entries = new Map<string, DocumentAccessRule[]>([
    ['allFiles:all', original],
    ['allFiles:10', denied],
  ]);
  const record = (id: string) =>
    entries.has(id) ? { get: (name: string) => (name === 'id' ? id : entries.get(id)) } : null;
  const model = {
    findByPk: async (id: string) => record(id),
    findAll: async () => Array.from(entries.keys(), record),
    upsert: async ({ id, rules }: { id: string; rules: DocumentAccessRule[] }) => entries.set(id, rules),
  };
  const adapter = new NocoBaseDocumentSectionRules({
    db: {
      getCollection: () => ({ model }),
      sequelize: { query: vi.fn() },
    },
  } as unknown as Plugin);
  await expect(adapter.saveSection('allFiles', null, denied, [], {})).rejects.toMatchObject({
    code: 'DOCUMENT_ACCESS_CONFLICT',
  });
  await adapter.saveSection('allFiles', null, [], original, {});
  expect(await adapter.read('allFiles', null)).toEqual([]);
  expect(await adapter.readLegacyAllFiles(null)).toEqual(original);
  await adapter.saveVed('legacy:10', [], denied, {});
  expect(await adapter.read('allFiles', '10')).toEqual(denied);
  expect(await adapter.readLegacyAllFiles('10')).toEqual([]);
  expect(entries.get('allFiles:all')).toEqual(original);
  expect(entries.get('allFiles:10')).toEqual(denied);
  const policies = await adapter.sectionPolicies('10');
  expect(policies.get('ved')?.allFiles).toEqual({ common: original, local: [] });
  expect(policies.get('contracts')?.allFiles).toEqual({ common: [], local: denied });
  expect(policies.get('contractsInactive')?.allFiles).toBeUndefined();
  await expect(adapter.saveVed('legacy:11', original, [], {})).rejects.toMatchObject({
    code: 'DOCUMENT_ACCESS_CONFLICT',
  });
  await adapter.saveVed('runs', denied, [], {});
  expect(await adapter.readJournal([])).toMatchObject({
    sections: [{ section: 'allFiles', companyId: '10', rules: denied }],
    ved: { legacyAllFiles: [{ companyId: null, rules: original }], rules: [{ target: 'runs', rules: denied }] },
  });
  await expect(adapter.saveVed('runs', [], [], {})).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
});

it('отклоняет сохранение устаревшего набора прав после первого изменения', async () => {
  const transaction = {};
  let stored: DocumentAccessRule[] = [];
  const model = {
    findByPk: vi.fn(async () => ({ get: () => stored })),
    upsert: vi.fn(async ({ rules }: { rules: DocumentAccessRule[] }) => {
      stored = rules;
    }),
  };
  const query = vi.fn();
  const plugin = {
    db: {
      getCollection: () => ({ model }),
      sequelize: {
        query,
        transaction: (callback: (value: object) => Promise<void>) => callback(transaction),
      },
    },
  } as unknown as Plugin;
  const sections = new NocoBaseDocumentSectionRules(plugin);
  const initial: DocumentAccessRule[] = [];
  const first: DocumentAccessRule[] = [{ kind: 'role', subject: 'manager', rights: { read: true, write: false } }];
  const second: DocumentAccessRule[] = [{ kind: 'role', subject: 'clerk', rights: { read: false } }];
  await sections.save('ved', '10', first, initial);
  await expect(sections.save('ved', '10', second, initial)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
  expect(stored).toEqual(first);
  expect(model.upsert).toHaveBeenCalledTimes(1);
});

it('читает несколько правил по путям одним запросом и использует один ключ для записи и чтения', async () => {
  const grants = [{ kind: 'role' as const, subject: 'manager', rights: { read: false } }];
  const entries = new Map<string, DocumentAccessRule[]>();
  const model = {
    findByPk: vi.fn(async (id: string) => ({ get: () => entries.get(id) })),
    upsert: vi.fn(async ({ id, rules }: { id: string; rules: DocumentAccessRule[] }) => entries.set(id, rules)),
    findAll: vi.fn(async ({ where }: { where: { id: string[] } }) =>
      where.id
        .filter((id) => entries.has(id))
        .map((id) => ({
          get: (name: string) => (name === 'id' ? id : entries.get(id)),
        })),
    ),
  };
  const plugin = { db: { getCollection: () => ({ model }), sequelize: { query: vi.fn() } } } as unknown as Plugin;
  const adapter = new NocoBaseDocumentSectionRules(plugin);
  const a = '["run","бухгалтерия"]',
    b = '["shipment","бухгалтерия"]';
  await adapter.savePattern(a, grants, [], {});
  expect(await adapter.readPatterns([a, b])).toEqual(new Map([[a, grants]]));
  expect(model.findAll).toHaveBeenCalledTimes(1);
  await expect(adapter.savePattern(a, [], [], {})).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
});

it('в журнале различает разделы компании и общие правила по полному пути, игнорирует пустые и неизвестные ключи', async () => {
  const rules: DocumentAccessRule[] = [{ kind: 'role', subject: 'manager', rights: { read: true } }];
  const entries = new Map<string, DocumentAccessRule[]>([
    ['ved:all', rules],
    ['requests:14', rules],
    ['contracts:14', []],
    ['unknown:all', rules],
    ['ved:other', rules],
  ]);
  const model = {
    findByPk: async (id: string) => ({ get: () => entries.get(id) }),
    upsert: async ({ id, rules }: { id: string; rules: DocumentAccessRule[] }) => entries.set(id, rules),
    findAll: vi.fn(async () =>
      Array.from(entries, ([id, rules]) => ({ get: (name: string) => (name === 'id' ? id : rules) })),
    ),
  };
  const plugin = { db: { getCollection: () => ({ model }), sequelize: { query: vi.fn() } } } as unknown as Plugin;
  const adapter = new NocoBaseDocumentSectionRules(plugin);
  const key = '["run","бухгалтерия"]';
  await adapter.savePattern(key, rules, [], {});
  expect(await adapter.readJournal([key, '["shipment","бухгалтерия"]'])).toEqual({
    sections: [
      { section: 'ved', companyId: null, rules },
      { section: 'requests', companyId: '14', rules },
    ],
    patterns: new Map([[key, rules]]),
  });
  expect(model.findAll).toHaveBeenCalledOnce();
});
