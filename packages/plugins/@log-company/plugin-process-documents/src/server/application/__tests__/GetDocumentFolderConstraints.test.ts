/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { expect, it, vi } from 'vitest';
import { GetDocumentFolderConstraints } from '../GetDocumentFolderConstraints';
import type { DocumentScopeService } from '../DocumentScopeService';
import { DocumentSectionAccess } from '../DocumentSectionAccess';

it('проверяет все уровни папки и не смешивает доступ разных ролей внутри раздела', async () => {
  const global = { kind: 'role' as const, subject: 'manager', rights: { read: true, download: true, write: false } };
  const local = { kind: 'role' as const, subject: 'assistant', rights: { read: false } };
  const sections = new DocumentSectionAccess({
    read: async (section, company) => {
      if (section === 'allFiles') return company === null ? [global] : [local];
      if (section === 'requests' && company === '10') return [{ ...global, rights: { download: false, write: true } }];
      return [];
    },
    save: vi.fn(),
  });
  const actor = { userId: '1', isRoot: false, roles: ['manager', 'assistant'], authorizationContext: {} };
  await expect(sections.allows('corporate', '10', 'read', actor)).resolves.toBe(true);
  await expect(sections.allows('corporate', '10', 'download', actor)).resolves.toBe(false);
  await expect(sections.allows('corporate', '11', 'download', actor)).resolves.toBe(true);
  await expect(sections.allows('requests', '10', 'write', actor)).resolves.toBe(false);
  await expect(sections.allows('permits', '10', 'delete', actor)).resolves.toBe(false);
  await expect(sections.get('ved', '10')).resolves.toMatchObject({ allFiles: { common: [global], local: [local] } });
});

it('возвращает правила ВЭД компании поставки и ограничения родителей без собственных правил папки', async () => {
  const localRule = { kind: 'role' as const, subject: 'certificate', rights: { read: false } };
  const sections = new DocumentSectionAccess({
    read: async (section, company) => (section === 'ved' && company === '10' ? [localRule] : []),
    save: async () => undefined,
  });
  const grants = { rules: [{ kind: 'role' as const, subject: 'manager', rights: { write: false } }] };
  const parent = { id: '60', title: 'Отчёты', grants };
  const folder = { id: '61', title: 'Бухгалтерия', grants: { rules: [localRule] } };
  const scope = { mode: 'shipment' as const, shipmentId: '51' };
  const scopes = {
    requireFolderById: vi.fn().mockResolvedValue(folder),
    resolveForFolder: vi.fn().mockResolvedValue(scope),
    getBreadcrumbs: vi.fn().mockResolvedValue([parent, folder]),
    folderPatternConstraints: vi.fn().mockResolvedValue([]),
    requireFolder: vi.fn().mockResolvedValue(parent),
  } as unknown as DocumentScopeService;
  const companies = vi.fn().mockResolvedValue(['10']);
  const result = await new GetDocumentFolderConstraints(scopes, sections, companies, vi.fn()).execute('61', null, {
    isRoot: true,
    userId: '1',
    authorizationContext: {},
  });
  expect(companies).toHaveBeenCalledWith(scope);
  expect(result).toEqual([
    {
      type: 'section',
      section: 'ved',
      title: 'ВЭД',
      policies: [{ rules: [localRule], inherited: [] }],
      readPolicies: [{ rules: [localRule], inherited: [] }],
    },
    { type: 'folder', folderId: parent.id, title: parent.title, grants },
  ]);
});

it('применяет к виртуальной учредительной папке разделы компании и права её существующего родителя', async () => {
  const grants = [{ kind: 'role', subject: 'clerk', level: 'read' }] as const;
  const scopes = {
    resolve: vi.fn().mockResolvedValue({ mode: 'company', companyId: '10', companyArea: 'company' }),
    folderPatternConstraints: vi.fn().mockResolvedValue([]),
    requireFolder: vi.fn().mockResolvedValue({ id: '20', title: 'По запросу', parentFolderId: null, grants }),
  } as unknown as DocumentScopeService;
  const sectionRead = vi.fn().mockResolvedValue([]);
  const sections = new DocumentSectionAccess({ read: sectionRead, save: vi.fn() });
  const constraints = new GetDocumentFolderConstraints(scopes, sections, vi.fn(), vi.fn());
  const result = await constraints.virtualCorporate('10', '20', {
    isRoot: true,
    userId: '1',
    authorizationContext: {},
  });
  expect(result).toEqual([
    expect.objectContaining({ section: 'company' }),
    expect.objectContaining({ section: 'requests' }),
    expect.objectContaining({ section: 'corporate' }),
    { type: 'folder', folderId: '20', title: 'По запросу', grants },
  ]);
});

it('добавляет ограничение по статусу контракта для вложенных папок соглашений', async () => {
  const scopes = {
    requireFolderById: vi.fn().mockResolvedValue({ id: '60' }),
    resolveForFolder: vi.fn().mockResolvedValue({ mode: 'company', companyId: '10', companyArea: 'contract:40' }),
    getBreadcrumbs: vi.fn().mockResolvedValue([{ id: '60', title: 'Копии' }]),
    folderPatternConstraints: vi.fn().mockResolvedValue([]),
  } as unknown as DocumentScopeService;
  const rule = { kind: 'role' as const, subject: 'manager', rights: { read: false } };
  const sections = new DocumentSectionAccess({
    read: async (section, company) => (section === 'contractsInactive' && company === '10' ? [rule] : []),
    save: vi.fn(),
  });
  const status = vi.fn().mockResolvedValue('contractsInactive');
  const constraints = new GetDocumentFolderConstraints(scopes, sections, vi.fn(), status);
  const result = await constraints.execute('60', null, { isRoot: true, userId: '1', authorizationContext: {} });
  expect(status).toHaveBeenCalledWith('40');
  expect(result).toMatchObject([
    { section: 'contracts' },
    { section: 'contractsInactive', policies: [{ rules: [rule] }] },
  ]);
});
