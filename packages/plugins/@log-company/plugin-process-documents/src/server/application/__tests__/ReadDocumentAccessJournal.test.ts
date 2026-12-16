/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it, vi } from 'vitest';
import { documentPatternKey, type DocumentAccessRule } from '../../../contracts/processDocuments';
import { ReadDocumentAccessJournal, type JournalFolder } from '../ReadDocumentAccessJournal';

const root = { isRoot: true, userId: '1', authorizationContext: {} };
const rule: DocumentAccessRule = { kind: 'role', subject: 'manager', rights: { rename: false } };
const companies = [
  { id: '1', title: 'Альфа' },
  { id: '2', title: 'Бета' },
];
const sections = [{ section: 'ved' as const, companyId: '2', rules: [rule] }];
const key = documentPatternKey('company', ['Архив', 'Копии']);
const folder: JournalFolder = {
  id: '1',
  title: 'Архив',
  parentId: null,
  owner: 'company',
  ownerId: '1',
  companyIds: ['1'],
  ownerTitle: '',
  grants: null,
};

function fixture(rows: JournalFolder[] = []) {
  const catalog = { companies: vi.fn(async () => companies), folders: vi.fn(async () => rows) };
  const rules = { readJournal: vi.fn(async () => ({ sections, patterns: new Map([[key, [rule]]]) })) };
  return { catalog, rules, journal: new ReadDocumentAccessJournal(catalog, rules) };
}

it('отсекает пользователя без прав до чтения компаний, папок и правил', async () => {
  const { catalog, rules, journal } = fixture();
  await expect(journal.execute({ ...root, isRoot: false })).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
  expect(catalog.companies).not.toHaveBeenCalled();
  expect(catalog.folders).not.toHaveBeenCalled();
  expect(rules.readJournal).not.toHaveBeenCalled();
});

it('объединяет совпадающие пути по владельцу, оставляет конкретные права и исключает повреждённые ссылки', async () => {
  const other = { ...folder, ownerId: '2', companyIds: ['2'] };
  const { journal, rules } = fixture([
    { ...folder, id: '3', parentId: '1', title: 'Копии' },
    { ...other, id: '4', parentId: '2', title: ' копии ', grants: { rules: [rule] } },
    folder,
    { ...other, id: '2', title: 'АРХИВ' },
    { ...other, id: '5', parentId: '1', title: 'Копии' },
    { ...other, id: '6', parentId: '6' },
    { ...folder, id: '7', owner: 'run' },
    { ...folder, id: '8', owner: 'shipment' },
  ]);
  const result = await journal.execute(root);
  expect(result.sections).toEqual(sections);
  expect(result.companies).toEqual(companies);
  expect(result.patterns.filter((entry) => entry.key === key)).toEqual([
    { key, owner: 'company', path: ['Архив', 'Копии'], matchCount: 2, rules: [rule], folderId: '3' },
  ]);
  expect(result.folders.filter((row) => row.key === key)).toMatchObject([
    { id: '3', grants: null, companyIds: ['1'] },
    { id: '4', grants: { rules: [rule] }, companyIds: ['2'] },
  ]);
  expect(result.folders.map(({ id }) => id).sort()).toEqual(['1', '2', '3', '4', '7', '8']);
  expect(
    result.patterns.filter((entry) => entry.path[0] === 'Архив' && entry.path.length === 1).map(({ owner }) => owner),
  ).toEqual(['company', 'run', 'shipment']);
  expect(rules.readJournal).toHaveBeenCalledOnce();
});

it('включает стандартные пути поставки и компании до появления первой папки', async () => {
  const { journal } = fixture();
  const { patterns, folders } = await journal.execute(root);
  expect(folders).toEqual([]);
  expect(patterns).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ owner: 'shipment', path: ['Бухгалтерия'], matchCount: 0 }),
      expect.objectContaining({ owner: 'company', path: ['По запросу', 'Учредительные документы'], matchCount: 0 }),
    ]),
  );
});
