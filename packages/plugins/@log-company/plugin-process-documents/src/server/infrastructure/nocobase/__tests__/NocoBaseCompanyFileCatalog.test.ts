/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Readable } from 'node:stream';
import { Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadCompanyFileCatalog } from '../../../application/ReadCompanyFileCatalog';
import { DocumentSectionAccess } from '../../../application/DocumentSectionAccess';
import { documentSectionRulesCollection } from '../../../collections/processDocumentSectionRules';
import { NocoBaseCompanyFileCatalog } from '../NocoBaseCompanyFileCatalog';
import { NocoBaseDocumentSectionRules } from '../NocoBaseDocumentSectionRules';
import { NocoBaseProcessDocumentAccess } from '../NocoBaseProcessDocumentAccess';

describe('Каталог компаний по правам файлового менеджера', () => {
  const can = vi.fn(() => null);
  const actor = { userId: '4', roles: ['manager'], isRoot: false, authorizationContext: { can } };
  const getFileStream = vi.fn(async () => ({ stream: Readable.from('pdf') }));
  let database: Database;
  let catalog: ReadCompanyFileCatalog;
  let access: NocoBaseProcessDocumentAccess;
  async function setRule(section: string, company: string, read: boolean) {
    await database.getRepository(documentSectionRulesCollection).create({
      values: { id: `${section}:${company}`, rules: [{ kind: 'role', subject: 'manager', rights: { read } }] },
    });
  }
  beforeEach(async () => {
    vi.clearAllMocks();
    database = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    database.collection({
      name: documentSectionRulesCollection,
      autoGenId: false,
      fields: [
        { name: 'id', type: 'string', primaryKey: true },
        { name: 'rules', type: 'json' },
      ],
    });
    database.collection({
      name: 'our_companies',
      fields: [
        { name: 'name', type: 'string' },
        { name: 'is_active', type: 'boolean' },
        { name: 'shipments', type: 'hasMany', target: 'shipments', foreignKey: 'company_id' },
      ],
    });
    database.collection({ name: 'users', fields: ['nickname', 'username'].map((name) => ({ name, type: 'string' })) });
    database.collection({ name: 'vehicles', fields: [{ name: 'registration_number', type: 'string' }] });
    database.collection({
      name: 'transport_runs',
      fields: [
        { name: 'run_number', type: 'integer' },
        { name: 'vehicle', type: 'belongsTo', target: 'vehicles' },
        {
          name: 'shipments',
          type: 'belongsToMany',
          target: 'shipments',
          through: 'run_shipments',
          foreignKey: 'runId',
          otherKey: 'shipmentId',
        },
      ],
    });
    database.collection({
      name: 'shipments',
      fields: [
        { name: 'company_id', type: 'integer' },
        { name: 'shipment_number', type: 'integer' },
        {
          name: 'runs',
          type: 'belongsToMany',
          target: 'transport_runs',
          through: 'run_shipments',
          foreignKey: 'shipmentId',
          otherKey: 'runId',
        },
      ],
    });
    database.collection({
      name: 'attachments',
      fields: [
        ...['title', 'extname', 'filename', 'secret'].map((name) => ({ name, type: 'string' })),
        { name: 'size', type: 'integer' },
        { name: 'createdBy', type: 'belongsTo', target: 'users' },
        { name: 'updatedBy', type: 'belongsTo', target: 'users' },
      ],
    });
    database.collection({
      name: 'contracts',
      fields: [
        { name: 'name', type: 'string' },
        { name: 'is_active', type: 'boolean' },
        { name: 'updatedBy', type: 'belongsTo', target: 'users' },
        { name: 'importers', type: 'belongsToMany', target: 'our_companies' },
        { name: 'documents', type: 'belongsToMany', target: 'attachments' },
      ],
    });
    await database.sync();
    for (const id of [10, 11, 12]) {
      await database.getRepository('our_companies').create({ values: { id, name: String(id), is_active: id === 10 } });
    }
    const plugin = { db: database } as Plugin;
    const sections = new DocumentSectionAccess(new NocoBaseDocumentSectionRules(plugin));
    access = new NocoBaseProcessDocumentAccess(plugin, sections);
    catalog = new ReadCompanyFileCatalog(new NocoBaseCompanyFileCatalog(database, { getFileStream }), access);
  });
  afterEach(async () => database.close());

  it('применяет новый корень компаний отдельно от ВЭД, сохраняя прежние запреты до явного изменения', async () => {
    await setRule('allFiles', '10', true);
    await setRule('companyFiles', '10', false);
    await setRule('companyFiles', '11', true);
    await setRule('allFiles', '12', true);
    await setRule('vedLegacy', '12', false);
    expect(await catalog.list({ kind: 'companies' }, 1, actor)).toMatchObject({
      rows: [
        { id: '10', visibleSections: ['ved'] },
        { id: '11', visibleSections: ['company', 'permits', 'contracts'] },
        { id: '12', visibleSections: ['company', 'permits', 'contracts'] },
      ],
    });
  });

  it('показывает новые компании и применяет исключения для всей компании и её разделов', async () => {
    await setRule('allFiles', 'all', true);
    await setRule('allFiles', '11', false);
    await setRule('contracts', '11', true);
    await setRule('ved', 'all', false);
    await setRule('ved', '12', true);
    await database.getRepository('our_companies').create({ values: { id: 13, name: '13' } });
    expect(await catalog.list({ kind: 'companies' }, 1, actor)).toMatchObject({
      total: 3,
      rows: ['10', '12', '13'].map((id) => ({ id, visibleSections: ['company', 'permits', 'contracts'] })),
    });
    await expect(catalog.list({ kind: 'contracts', companyId: '11', active: true }, 1, actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });

  it('не распространяет прежнее правило company на другие разделы', async () => {
    await setRule('company', '10', true);
    await setRule('allFiles', '11', true);
    await setRule('contracts', '11', false);
    await setRule('contracts', '12', true);
    expect(await catalog.list({ kind: 'companies' }, 1, actor)).toMatchObject({
      total: 3,
      rows: [
        { id: '10', visibleSections: ['company'] },
        { id: '11', visibleSections: ['company', 'ved', 'permits'] },
        { id: '12', visibleSections: ['contracts'] },
      ],
    });
  });

  it('для окон возвращает статус и только видимые разделы с учётом исключений', async () => {
    await setRule('ved', 'all', true);
    await setRule('ved', '11', false);
    await setRule('contracts', '11', true);
    await setRule('ved', '12', false);
    expect(await catalog.list({ kind: 'companies' }, 1, actor)).toMatchObject({
      total: 2,
      rows: [
        { id: '10', isActive: true, visibleSections: ['ved'] },
        { id: '11', isActive: false, visibleSections: ['contracts'] },
      ],
    });
  });

  it('фильтрует до пагинации, учитывая общие права, переопределение компании и реальный корень раздела', async () => {
    await setRule('requests', '12', true);
    expect(await catalog.list({ kind: 'companies' }, 1, actor)).toEqual({ rows: [], total: 0 });
    await setRule('contracts', 'all', true);
    await setRule('contracts', '11', false);
    await setRule('contracts', '12', false);
    expect(await catalog.list({ kind: 'companies' }, 1, actor)).toMatchObject({ rows: [{ id: '10' }], total: 1 });
    expect(await catalog.list({ kind: 'companies' }, 2, actor)).toEqual({ rows: [], total: 1 });
    expect(can).not.toHaveBeenCalled();
  });

  it('подставляет поля текущего пользователя в правила доступа внутри транзакции', async () => {
    await setRule('allFiles', 'all', true);
    await database.getRepository('users').create({ values: { id: 4, username: '10' } });
    const current = {
      ...actor,
      authorizationContext: {
        state: { currentUser: { id: 4 } },
        get: vi.fn(),
        can: () => ({ params: { filter: { name: '{{$user.username}}' } } }),
      },
    };
    await database.sequelize.transaction(async (tx) => {
      const queries = vi.spyOn(database.sequelize, 'query');
      try {
        await access.assertAttachmentRead('corporate', '10', current, tx);
        await expect(access.assertAttachmentRead('corporate', '11', current, tx)).rejects.toMatchObject({
          code: 'DOCUMENT_ACCESS_DENIED',
        });
        expect(queries.mock.calls.every(([, options]) => options?.transaction === tx)).toBe(true);
      } finally {
        queries.mockRestore();
      }
    });
  });

  it('проверяет контракт, компанию и вложение через одно соединение с пересылкой', async () => {
    await setRule('contracts', '10', true);
    await database.getRepository('attachments').create({ values: { id: 60, title: 'Документ', extname: '.pdf' } });
    await database.getRepository('contracts').create({
      values: { id: 20, is_active: true, importers: [10], documents: [60] },
    });
    const metadata = new ReadCompanyFileCatalog(new NocoBaseCompanyFileCatalog(database, 'metadata'), access);
    await database.sequelize.transaction(async (tx) => {
      const queries = vi.spyOn(database.sequelize, 'query');
      try {
        await expect(metadata.open('10', '20', '60', actor, 'read', tx)).resolves.toMatchObject({
          filename: 'Документ.pdf',
        });
        await expect(metadata.open('10', '20', '61', actor, 'read', tx)).rejects.toMatchObject({
          code: 'DOCUMENT_NOT_FOUND',
        });
        expect(queries.mock.calls.every(([, options]) => options?.transaction === tx)).toBe(true);
      } finally {
        queries.mockRestore();
      }
    });
  });

  it('выдаёт основные документы только связанного контракта и только при доступе к его разделу', async () => {
    await setRule('contracts', '10', true);
    const files = database.getRepository('attachments');
    for (const id of [60, 61])
      await files.create({
        values: { id, title: 'Документ', extname: '.pdf', filename: 'object', size: 3, secret: 'private' },
      });
    const contracts = database.getRepository('contracts');
    await contracts.create({
      values: { id: 20, name: 'Договор', is_active: true, importers: [10, 11], documents: [60] },
    });
    await contracts.create({ values: { id: 21, name: 'Другой', is_active: true, importers: [11], documents: [61] } });
    await contracts.create({ values: { id: 22, name: 'Закрытый', is_active: null, importers: [10] } });
    expect(await catalog.list({ kind: 'contracts', companyId: '10', active: true }, 1, actor)).toMatchObject({
      rows: [{ id: '20' }],
      total: 1,
    });
    expect(await catalog.list({ kind: 'contracts', companyId: '10', active: false }, 1, actor)).toMatchObject({
      rows: [{ id: '22' }],
      total: 1,
    });
    const page = await catalog.list({ kind: 'contractAttachments', companyId: '10', contractId: '20' }, 1, actor);
    expect(page).toMatchObject({ rows: [{ id: '60', title: 'Документ.pdf', file_size: 3 }], total: 1 });
    expect(page.rows[0]).not.toHaveProperty('secret');
    await expect(catalog.open('11', '20', '60', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(catalog.open('10', '21', '61', actor)).rejects.toMatchObject({ code: 'OWNER_NOT_FOUND' });
    await expect(catalog.open('10', '20', '61', actor)).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    expect(getFileStream).not.toHaveBeenCalled();
    await expect(catalog.open('10', '20', '60', actor)).resolves.toMatchObject({ filename: 'Документ.pdf' });
    expect(getFileStream).toHaveBeenCalledTimes(1);
    expect(can).not.toHaveBeenCalled();
  });

  it('проверяет реальный статус при просмотре и скачивании напрямую и после смены статуса', async () => {
    await setRule('contracts', '10', true);
    await setRule('contractsInactive', 'all', false);
    await database.getRepository(documentSectionRulesCollection).create({
      values: { id: 'contractsActive:10', rules: [{ kind: 'role', subject: 'manager', rights: { download: false } }] },
    });
    await database
      .getRepository('attachments')
      .create({ values: { id: 60, title: 'Документ', extname: '.pdf', filename: 'object', size: 3 } });
    const contracts = database.getRepository('contracts');
    await contracts.create({ values: { id: 20, name: 'Договор', is_active: true, importers: [10], documents: [60] } });
    const query = { kind: 'contractAttachments', companyId: '10', contractId: '20' } as const;
    const agreements = { mode: 'company', companyId: '10', companyArea: 'contract:20' } as const;
    const denied = { code: 'DOCUMENT_ACCESS_DENIED' };
    await expect(access.assertCompanyAccess(agreements, 'read', actor)).resolves.toBeUndefined();
    await expect(access.assertCompanyAccess(agreements, 'download', actor)).rejects.toMatchObject(denied);
    await expect(catalog.list({ kind: 'contracts', companyId: '10', active: false }, 1, actor)).rejects.toMatchObject(
      denied,
    );
    await expect(catalog.list(query, 1, actor)).resolves.toMatchObject({ rows: [{ id: '60', canDownload: false }] });
    await expect(catalog.open('10', '20', '60', actor)).rejects.toMatchObject(denied);
    await expect(catalog.open('10', '20', '60', actor, 'read')).resolves.toMatchObject({ filename: 'Документ.pdf' });
    await contracts.update({ filterByTk: 20, values: { is_active: null } });
    await expect(access.assertCompanyAccess(agreements, 'read', actor)).rejects.toMatchObject(denied);
    await expect(access.assertAttachmentSection('contracts', '20', 'read', actor)).rejects.toMatchObject(denied);
    await expect(catalog.list(query, 1, actor)).rejects.toMatchObject(denied);
    await expect(catalog.open('10', '20', '60', actor, 'read')).rejects.toMatchObject(denied);
    await expect(catalog.open('10', '20', '60', actor)).rejects.toMatchObject(denied);
    expect(getFileStream).toHaveBeenCalledTimes(1);
  });

  it('различает последнего редактора контракта и автора и редактора вложения', async () => {
    await setRule('contracts', '10', true);
    await database.getRepository('users').create({ values: { id: 1, nickname: 'Автор', username: 'creator' } });
    await database.getRepository('users').create({ values: { id: 2, username: 'editor' } });
    await database.getRepository('attachments').create({
      values: { id: 60, title: 'Документ', createdById: 1, updatedById: 2 },
    });
    await database.getRepository('contracts').create({
      values: { id: 20, name: 'Договор', is_active: true, importers: [10], documents: [60], updatedById: 1 },
    });
    const contracts = await catalog.list({ kind: 'contracts', companyId: '10', active: true }, 1, actor);
    expect(contracts.rows[0]).toMatchObject({ updatedByName: 'Автор', updatedAt: expect.any(String) });
    const files = await catalog.list({ kind: 'contractAttachments', companyId: '10', contractId: '20' }, 1, actor);
    expect(files.rows[0]).toMatchObject({
      author: 'Автор',
      updatedByName: 'editor',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(files.rows[0]).not.toHaveProperty('updatedById');
  });

  it('сохраняет права карточки у поставки без компании даже в доступном общем машине', async () => {
    await setRule('ved', 'all', true);
    await database.getRepository('transport_runs').create({ values: { id: 90, run_number: 1 } });
    const shipments = database.getRepository('shipments');
    await shipments.create({ values: { id: 30, company_id: 10, shipment_number: 30, runs: [90] } });
    await shipments.create({ values: { id: 31, company_id: null, shipment_number: 31, runs: [90] } });
    expect(await catalog.list({ kind: 'shipments', runId: '90' }, 1, actor)).toMatchObject({
      rows: [{ id: '30' }],
      total: 1,
    });
    expect(can).toHaveBeenCalledWith({ resource: 'shipments', action: 'get' });
  });

  it('ограничивает машины и поставки доступными компаниями, сохраняя общую дату машины', async () => {
    await setRule('ved', '10', true);
    await database.getRepository('transport_runs').create({ values: { id: 90, run_number: 1 } });
    const shipments = database.getRepository('shipments');
    for (const [id, company_id, month] of [
      [30, 10, '12'],
      [31, 11, '10'],
    ]) {
      await shipments.create({
        values: { id, company_id, shipment_number: id, runs: [90], createdAt: new Date(`2025-${month}-01T00:00:00Z`) },
      });
    }
    await shipments.create({ values: { id: 32, company_id: 10, shipment_number: 32 } });
    expect(await catalog.list({ kind: 'shipments', runId: '90' }, 1, actor)).toMatchObject({
      rows: [{ id: '30' }],
      total: 1,
    });
    expect(await catalog.list({ kind: 'shipments', companyId: '10' }, 1, actor)).toMatchObject({
      rows: [{ id: '32' }],
      total: 1,
    });
    expect(await catalog.list({ kind: 'companies', runId: '90' }, 1, actor)).toMatchObject({ rows: [{ id: '10' }] });
    expect(await catalog.list({ kind: 'runs', companyId: '10' }, 1, actor)).toMatchObject({
      rows: [{ id: '90' }],
      total: 1,
    });
    const folders = await catalog.runFolders('10', actor);
    expect(folders[0]?.children?.[0]?.id).toBe('2025-10');
    await expect(catalog.runFolders('11', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(catalog.list({ kind: 'shipments', runId: '90', companyId: '12' }, 1, actor)).rejects.toMatchObject({
      code: 'OWNER_NOT_FOUND',
    });
    expect(can).not.toHaveBeenCalled();
  });
});
