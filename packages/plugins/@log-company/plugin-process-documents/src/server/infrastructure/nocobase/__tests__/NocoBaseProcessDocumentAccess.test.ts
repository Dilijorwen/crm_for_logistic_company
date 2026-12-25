/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { RelationField } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import type { DocumentAccessRule } from '../../../../contracts/processDocuments';
import { NocoBaseProcessDocumentAccess } from '../NocoBaseProcessDocumentAccess';
import { DocumentSectionAccess } from '../../../application/DocumentSectionAccess';

function fixture() {
  const findCompany = vi.fn(async () => ({ id: '10' }));
  const findRun = vi.fn(
    async (): Promise<{ get: (name: string) => unknown } | null> => ({
      get: (name) => (name === 'shipments' ? [{ company_id: '10' }] : '10'),
    }),
  );
  const plugin = {
    db: {
      getCollection: (name: string) =>
        name === 'permit_documents' ? { getField: (key: string) => key === 'workspace_section' } : undefined,
      getRepository: (name: string) => ({ findOne: name === 'our_companies' ? findCompany : findRun }),
    },
  } as unknown as Plugin;
  const can = vi.fn(({ action }: { resource: string; action: string }) => (action === 'get' ? {} : null));
  const actor = { userId: '7', isRoot: false, authorizationContext: { can } };
  const sections = new DocumentSectionAccess({
    read: async (_section, company) =>
      company === null ? [{ kind: 'user', subject: '7', rights: { read: true } }] : [],
    save: vi.fn(),
  });
  return { actor, can, findCompany, findRun, access: new NocoBaseProcessDocumentAccess(plugin, sections) };
}

it('различает разрешённые колонки и вложенные поля NocoBase при просмотре', async () => {
  const plugin = {
    db: {
      getCollection: () => ({
        getField: (name: string) => (name === 'documents' ? Object.create(RelationField.prototype) : undefined),
      }),
    },
  } as unknown as Plugin;
  const access = new NocoBaseProcessDocumentAccess(
    plugin,
    new DocumentSectionAccess({ read: async () => [], save: vi.fn() }),
  );
  const can = vi.fn().mockReturnValue({ params: { fields: ['id', 'name'], appends: [] } });
  const actor = { userId: '7', isRoot: false, authorizationContext: { can } };
  await expect(access.permissionFilter('contracts', 'get', actor, 'documents')).resolves.toBeNull();
  await expect(access.permissionFilter('contracts', 'get', actor, 'name')).resolves.toEqual({});
  await expect(access.permissionFilter('contracts', 'get', actor, 'company_id')).resolves.toBeNull();
  can.mockReturnValue({ params: { fields: ['id'], appends: ['documents'] } });
  await expect(access.permissionFilter('contracts', 'list', actor, 'documents')).resolves.toEqual({});
});

function contractPlugin(importers = ['10']) {
  const contract = { is_active: true, importers: importers.map((id) => ({ id })) };
  const plugin = {
    db: {
      getRepository: (name: string) => ({
        findOne: async () => (name === 'contracts' ? { get: () => contract } : { id: '10' }),
      }),
    },
  } as unknown as Plugin;
  return { plugin, contract };
}

it('проверяет статус договора и одну роль для всех компаний, вложений и допсоглашений', async () => {
  const { plugin, contract } = contractPlugin(['10', '11']);
  const role = {
    kind: 'role' as const,
    subject: 'manager',
    rights: { read: true, write: true, download: true, rename: true, delete: true },
  };
  const sections = new DocumentSectionAccess({
    read: async (section, company) => {
      if (section === 'contracts' && !company) return [role];
      if (section === 'contractsActive' && company === '10') return [{ ...role, rights: { read: false } }];
      if (section === 'contractsActive' && company === '11') return [{ ...role, subject: 'assistant' }];
      return [];
    },
    save: vi.fn(),
  });
  const actor = {
    userId: '7',
    isRoot: false,
    roles: ['manager', 'assistant'],
    authorizationContext: { can: () => ({}) },
  };
  const access = new NocoBaseProcessDocumentAccess(plugin, sections);
  const scope = { mode: 'company', companyId: '10', companyArea: 'contract:40' } as const;
  await expect(access.attachmentPermissions('contracts', '40', actor)).resolves.toEqual({
    canRead: false,
    canWrite: false,
    canDownload: false,
    canDelete: false,
  });
  for (const operation of ['read', 'write', 'rename', 'delete', 'download'] as const) {
    await expect(access.assertCompanyAccess(scope, operation, actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(access.assertAttachmentSection('contracts', '40', operation, actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  }
  await expect(access.assertCompanyAccess({ ...scope, companyId: '11' }, 'download', actor)).resolves.toBeUndefined();
  contract.is_active = false;
  await expect(access.assertCompanyAccess(scope, 'write', actor)).resolves.toBeUndefined();
  await expect(access.attachmentPermissions('contracts', '40', actor)).resolves.toEqual({
    canRead: true,
    canWrite: true,
    canDownload: true,
    canDelete: true,
  });
});

describe('Access to shared run documents', () => {
  it('проверяет связь контракта с компанией перед доступом к дополнительным соглашениям', async () => {
    const { plugin } = contractPlugin();
    const sections = new DocumentSectionAccess({
      read: async (section) =>
        section === 'contracts'
          ? [{ kind: 'role', subject: 'manager', rights: { read: true, write: false, rename: true } }]
          : [],
      save: async () => undefined,
    });
    const access = new NocoBaseProcessDocumentAccess(plugin, sections);
    const actor = {
      userId: '7',
      isRoot: false,
      roles: ['manager'],
      authorizationContext: { can: ({ action }: { action: string }) => (action === 'get' ? {} : null) },
    };
    const scope = { mode: 'company', companyId: '10', companyArea: 'contract:40' } as const;
    await expect(access.assertCompanyAccess(scope, 'read', actor)).resolves.toBeUndefined();
    await expect(access.assertCompanyAccess(scope, 'rename', actor)).resolves.toBeUndefined();
    await expect(access.assertCompanyAccess(scope, 'write', actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(access.assertCompanyAccess({ ...scope, companyId: '11' }, 'read', actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });
  it('выдаёт доступ к файлам компании и соглашениям без доступа к карточкам', async () => {
    const { plugin } = contractPlugin();
    const sections = new DocumentSectionAccess({
      read: async (_section, company) =>
        company === '10' ? [{ kind: 'role', subject: 'manager', rights: { read: true, rename: true } }] : [],
      save: vi.fn(),
    });
    const access = new NocoBaseProcessDocumentAccess(plugin, sections);
    const can = vi.fn(({ action }: { action: string; resource: string }) => (action === 'get' ? {} : null));
    const actor = { userId: '7', roles: ['manager'], isRoot: false, authorizationContext: { can } };
    const scope = { mode: 'company', companyId: '10', companyArea: 'contract:40' } as const;
    await expect(access.assertCompanyAccess(scope, 'write', actor)).resolves.toBeUndefined();
    await expect(
      access.assertCompanyAccess({ ...scope, companyArea: 'company' }, 'rename', actor),
    ).resolves.toBeUndefined();
    await expect(access.assertCompanyAccess(scope, 'delete', actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    can.mockImplementation(({ resource }) => (resource === 'contracts' ? null : {}));
    await expect(access.assertCompanyAccess(scope, 'write', actor)).resolves.toBeUndefined();
    await expect(access.assertCompanyAccess(scope, 'read', { ...actor, roles: ['other'] })).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    expect(can).not.toHaveBeenCalled();
  });
  it('проверяет право загрузки в разделе разрешительных документов компании', async () => {
    const plugin = { db: { getRepository: () => ({ findOne: async () => ({ id: '10' }) }) } } as unknown as Plugin;
    const sections = new DocumentSectionAccess({
      read: async (section) => [
        { kind: 'role', subject: 'manager', rights: { read: true, write: section !== 'permits' } },
      ],
      save: async () => undefined,
    });
    const access = new NocoBaseProcessDocumentAccess(plugin, sections);
    const actor = { userId: '7', isRoot: false, roles: ['manager'], authorizationContext: { can: () => ({}) } };
    const scope = { mode: 'company', companyId: '10', companyArea: 'permits' } as const;
    await expect(access.assertCompanyAccess(scope, 'read', actor)).resolves.toBeUndefined();
    await expect(access.assertCompanyAccess(scope, 'write', actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(
      access.assertCompanyAccess({ ...scope, companyArea: 'company' }, 'write', actor),
    ).resolves.toBeUndefined();
  });
  it('blocks writes in both the customs card and company catalog when a linked company denies them', async () => {
    const findOne = vi.fn(async () => ({
      get: (key: string) => (key === 'shipments' ? [{ company_id: '10' }, { company_id: '11' }] : '10'),
    }));
    const plugin = { db: { getRepository: () => ({ findOne }) } } as unknown as Plugin;
    const sections = new DocumentSectionAccess({
      read: async (_section, company) => [
        { kind: 'role', subject: 'declarant', rights: { read: true, write: company !== '10' } },
      ],
      save: async () => undefined,
    });
    const access = new NocoBaseProcessDocumentAccess(plugin, sections);
    const actor = { userId: '7', isRoot: false, roles: ['declarant'], authorizationContext: { can: () => ({}) } };
    await expect(access.assertAccess('42', 'read', actor)).resolves.toBeUndefined();
    await expect(access.assertAccess('42', 'write', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(access.assertRunAccess('87', 'write', actor, null)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(access.assertRunAccess('87', 'write', actor, '11')).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });
  it('открывает файлы связанного машины без права на карточку, в том числе по ID', async () => {
    const { actor, access, can } = fixture();
    can.mockReturnValue(null);
    await expect(access.assertRunAccess('87', 'read', actor, null)).resolves.toBeUndefined();
    await expect(access.assertRunAccess('87', 'write', actor, '10')).resolves.toBeUndefined();
    await expect(access.assertRunAccess('87', 'read', actor, '11')).rejects.toMatchObject({ code: 'OWNER_NOT_FOUND' });
    await expect(access.assertRunAccess('87', 'delete', actor, null)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    expect(can).not.toHaveBeenCalled();
  });

  it('для машины вне каталога учитывает видимость исходной записи и точное назначение черновика', async () => {
    const { actor, access, can, findRun } = fixture();
    findRun.mockResolvedValue({ get: () => [] });
    can.mockImplementation(({ action }) => (action === 'create' ? {} : null));
    const creator = { ...actor, creatingOwner: { resource: 'transport_runs' as const, recordId: '87' } };
    await expect(access.assertRunAccess('87', 'write', creator, null, {})).resolves.toBeUndefined();
    await expect(access.assertRunAccess('88', 'write', creator, null, {})).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    findRun.mockResolvedValue(null);
    await expect(access.assertRunAccess('87', 'read', actor, null)).rejects.toMatchObject({ code: 'OWNER_NOT_FOUND' });
  });

  it('does not allow a permit upload when access to the attachments field is excluded', async () => {
    const { actor, access, can } = fixture();
    can.mockImplementation(() => ({ params: { whitelist: ['title'] } }));
    await expect(access.assertPermitUpload('50', actor, {})).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    can.mockImplementation(() => ({ params: { whitelist: ['documents'] } }));
    await expect(access.assertPermitUpload('50', actor, {})).resolves.toBeUndefined();
  });
});

describe('Удаление документов ВЭД', () => {
  function fixture(rules: Record<string, DocumentAccessRule[]> = {}) {
    const records = {
      our_companies: { id: '11' },
      shipments: { get: () => '10' },
      transport_runs: { get: () => [{ company_id: '10' }, { company_id: '11' }] },
    };
    const plugin = {
      db: {
        getRepository: (name: keyof typeof records) => ({
          findOne: async ({ filter }: { filter?: { $and?: unknown } }) => (filter?.$and ? null : records[name]),
        }),
      },
    } as unknown as Plugin;
    const sections = new DocumentSectionAccess({
      read: async (section, company) => (section === 'ved' ? rules[company ?? 'common'] ?? [] : []),
      save: async () => undefined,
    });
    const can = vi.fn(({ action }: { resource: string; action: string }) =>
      action === 'get' ? { params: {} as { filter?: Record<string, string> } } : null,
    );
    const actor = {
      userId: '7',
      isRoot: false,
      roles: ['manager'],
      authorizationContext: { can, get: () => undefined, state: {} },
    };
    return { access: new NocoBaseProcessDocumentAccess(plugin, sections), can, actor };
  }

  const allowDelete: DocumentAccessRule = { kind: 'role', subject: 'manager', rights: { read: true, delete: true } };

  it('позволяет удалять документы поставки и машины без изменения или удаления самих записей', async () => {
    const { access, actor } = fixture({ common: [allowDelete] });
    await expect(access.assertAccess('42', 'delete', actor)).resolves.toBeUndefined();
    await expect(access.assertRunAccess('87', 'delete', actor, null)).resolves.toBeUndefined();
  });

  it('не разрешает удаление по умолчанию даже при полном доступе к записям ВЭД', async () => {
    const { access, actor, can } = fixture();
    can.mockReturnValue({ params: {} });
    await expect(access.assertAccess('42', 'delete', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(access.assertRunAccess('87', 'delete', actor, null)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });

  it('учитывает запрет компании для поставки и общего комплекта машины', async () => {
    const { access, actor, can } = fixture({
      common: [allowDelete],
      '10': [{ kind: 'user', subject: '7', rights: { delete: false } }],
    });
    await expect(access.assertAccess('42', 'delete', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(access.assertRunAccess('87', 'delete', actor, '11')).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    expect(can).not.toHaveBeenCalled();
  });

  it('проверяет файловое разрешение независимо от штатной видимости записи и её фильтра данных', async () => {
    const { access, actor, can } = fixture({ common: [allowDelete] });
    can.mockReturnValue(null);
    await expect(access.assertAccess('42', 'delete', actor)).resolves.toBeUndefined();
    can.mockReturnValue({ params: { filter: { id: '100' } } });
    await expect(access.assertRunAccess('87', 'delete', actor, null)).resolves.toBeUndefined();
    await expect(access.assertAccess('42', 'read', { ...actor, roles: ['other'] })).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    expect(can).not.toHaveBeenCalled();
  });

  it('наследует право просмотра ВЭД выбранной компании в новой поставке', async () => {
    const { access, actor } = fixture({
      common: [{ kind: 'role', subject: 'manager', rights: { read: true } }],
      '10': [{ kind: 'role', subject: 'manager', rights: { read: false } }],
    });
    await expect(access.assertDraftAccess('read', actor, '11')).resolves.toBeUndefined();
    await expect(access.assertDraftAccess('read', actor, '10')).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(access.assertDraftAccess('write', actor, '10')).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });

  it('сохраняет прежние права удаления файлов из несохранённого черновика', async () => {
    const unrestricted = fixture({ common: [{ ...allowDelete, rights: { read: true } }] });
    await expect(unrestricted.access.assertDraftAccess('delete', unrestricted.actor)).resolves.toBeUndefined();
    const restricted = fixture({ common: [{ ...allowDelete, rights: { delete: false } }] });
    await expect(restricted.access.assertDraftAccess('delete', restricted.actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });
});

it('учитывает запрет родителя для старых учредительных файлов и для списка разрешений', async () => {
  const plugin = { db: { getRepository: () => ({ findOne: async () => ({ id: '10' }) }) } } as unknown as Plugin;
  const sections = new DocumentSectionAccess({
    read: async (section, company) =>
      company === '10' ? [{ kind: 'role', subject: 'manager', rights: { read: section !== 'requests' } }] : [],
    save: vi.fn(),
  });
  const access = new NocoBaseProcessDocumentAccess(plugin, sections);
  const actor = { userId: '7', isRoot: false, roles: ['manager'], authorizationContext: {} };
  await expect(access.assertCompanyAccess({ mode: 'company', companyId: '10' }, 'read', actor)).rejects.toMatchObject({
    code: 'DOCUMENT_ACCESS_DENIED',
  });
  expect((await access.sectionPermissions('10', actor)).sections.corporate).toBe(false);
});

it('одинаково определяет компании общего машины для редактора прав и для файла', async () => {
  const { access, findRun, actor, can } = fixture();
  findRun.mockResolvedValue({ get: () => [{ company_id: '10' }, { company_id: null }, { company_id: '10' }] });
  expect(await access.documentCompanies({ mode: 'run', runId: '87' })).toEqual(['10']);
  await expect(access.assertRunAccess('87', 'read', actor, null)).resolves.toBeUndefined();
  expect(can).not.toHaveBeenCalled();
});
