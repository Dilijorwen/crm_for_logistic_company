/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it, vi } from 'vitest';
import type { DocumentAccessRule, DocumentRights, DocumentSection } from '../../../contracts/processDocuments';
import { DocumentSectionAccess } from '../DocumentSectionAccess';
import { ReadCompanyFileCatalog, type CatalogSectionRuleSet } from '../ReadCompanyFileCatalog';
import { parseAccessChange } from '../../interfaces/http/documentAccessInput';

const actor = { userId: '5', roles: ['manager', 'other'], isRoot: false, authorizationContext: {} };
const grant = (rights: DocumentRights, subject = 'manager'): DocumentAccessRule => ({ kind: 'role', subject, rights });
const rules: CatalogSectionRuleSet[] = [
  { section: 'permits', companyId: null, rules: [grant({ read: true, download: true })] },
  { section: 'permitsArchive', companyId: null, rules: [grant({ download: false })] },
  { section: 'permitsArchive', companyId: '11', rules: [grant({ download: true })] },
  { section: 'contracts', companyId: null, rules: [grant({ read: true })] },
  { section: 'contractsInactive', companyId: '11', rules: [grant({ read: false }), grant({ read: true }, 'other')] },
  { section: 'permitsWorking', companyId: '11', rules: [grant({ read: false })] },
];
const read = async (section: DocumentSection, companyId: string | null) =>
  rules.find((row) => row.section === section && row.companyId === companyId)?.rules ?? [];
it('регистры договоров и папки разрешительных принимают только сужение прав раздела по каждой роли', async () => {
  const access = new DocumentSectionAccess({ read, save: vi.fn() });
  expect(await access.allows('contractsActive', '11', 'read', actor)).toBe(true);
  expect(await access.allows('contractsInactive', '11', 'read', actor)).toBe(false);
  expect(await access.allows('contractsInactive', '10', 'read', actor)).toBe(true);
  expect(await access.allows('permitsArchive', '11', 'read', actor)).toBe(true);
  expect(await access.allows('permitsArchive', '11', 'download', actor)).toBe(false);
  expect(await access.allows('permitsWorking', '11', 'read', actor)).toBe(false);
  expect(await access.allows('permitsRenewed', '11', 'download', actor)).toBe(true);
  expect(await access.allows('permitsRenewed', '11', 'read', { ...actor, roles: ['other'] })).toBe(false);
  for (const section of [
    'contractsActive',
    'contractsInactive',
    'permitsWorking',
    'permitsArchive',
    'permitsRenewed',
  ]) {
    const change = { kind: 'section', section, rules: [grant({ download: false })], expectedRules: [] };
    expect(parseAccessChange(change)).toMatchObject(change);
  }
});
it('список компаний выдаёт запрещённый статус только в нужной компании и не объединяет роли', async () => {
  const reader = {
    list: async () => ({
      rows: [
        { id: '10', title: 'Альфа' },
        { id: '11', title: 'Бета' },
      ],
      total: 2,
    }),
    sectionRules: async (sections: readonly DocumentSection[]) => rules.filter((row) => sections.includes(row.section)),
    orphanRunShipments: vi.fn(),
    processRows: vi.fn(),
    runFolders: vi.fn(),
    open: vi.fn(),
  };
  const catalog = new ReadCompanyFileCatalog(reader, {
    readableOrphans: vi.fn(),
    catalogDownload: vi.fn(),
    sectionPermissions: vi.fn(),
    assertRunAccess: vi.fn(),
  });
  const { rows } = await catalog.list({ kind: 'companies' }, 1, actor);
  expect(rows[0]).not.toHaveProperty('hiddenContractStatuses');
  expect(rows[1]).toHaveProperty('hiddenContractStatuses', ['contractsInactive']);
});
