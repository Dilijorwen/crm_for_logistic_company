/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash, randomUUID } from 'node:crypto';
import { DocumentLinks } from '../../../application/DocumentLinks';
import { DownloadProcessDocument } from '../../../application/DownloadProcessDocument';
import { Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReadCompanyFileCatalog } from '../../../application/ReadCompanyFileCatalog';
import { NocoBaseCompanyFileCatalog } from '../NocoBaseCompanyFileCatalog';
import { catalogNodeTitle } from '../../../../contracts/documentCatalog';
import { DocumentSectionAccess } from '../../../application/DocumentSectionAccess';
import { DocumentScopeService } from '../../../application/DocumentScopeService';
import { ReadDocumentAccessJournal } from '../../../application/ReadDocumentAccessJournal';
import { SearchCatalogDocuments } from '../../../application/SearchCatalogDocuments';
import sectionRules from '../../../collections/processDocumentSectionRules';
import folderCollection from '../../../collections/processDocumentFolders';
import documentCollection from '../../../collections/processDocuments';
import { NocoBaseProcessDocumentsRepository } from '../../persistence/nocobase/NocoBaseProcessDocumentsRepository';
import { NocoBaseCatalogSearch } from '../NocoBaseCatalogSearch';
import { NocoBaseProcessDocumentAccess } from '../NocoBaseProcessDocumentAccess';
import { NocoBaseDocumentSectionRules } from '../NocoBaseDocumentSectionRules';
import { NocoBaseAccessJournalCatalog } from '../NocoBaseAccessJournalCatalog';
import { createCatalogSearchCursorCodec } from '../CatalogSearchCursorCodec';
import { catalogAccessRevision } from '../catalogAccessRevision';

const run = process.env.PROCESS_DOCUMENTS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(run)('Окна компаний и права в PostgreSQL', () => {
  const schema = 'catalog_test_' + randomUUID().replaceAll('-', '');
  const actor = { userId: '4', roles: ['manager'], isRoot: false, authorizationContext: {} };
  let database: Database;
  let search: SearchCatalogDocuments;
  let journal: ReadDocumentAccessJournal;
  let links: DocumentLinks;
  const open = vi.fn().mockResolvedValue('bytes');
  const reference = (id: string) => ({ kind: 'document' as const, ownerId: id, fileId: id });

  beforeAll(async () => {
    const name = process.env.DB_DATABASE ?? '';
    if (
      !name.startsWith('process_documents_test_') ||
      !process.env.DB_TEST_PREFIX?.startsWith('process_documents_test')
    )
      throw new Error('Для теста нужна отдельная база process_documents_test_.');
    database = new Database({
      dialect: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? '5432'),
      username: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: name,
      logging: false,
      schema,
    });
    database.on('afterConnect', async (connection: { query(sql: string): Promise<unknown> }) => {
      await connection.query('set search_path to ' + schema);
    });
    database.collection({
      name: 'our_companies',
      fields: [
        { name: 'name', type: 'string' },
        { name: 'is_active', type: 'boolean' },
      ],
    });
    database.collection({
      name: 'shipments',
      timestamps: false,
      fields: [
        { name: 'company_id', type: 'bigInt' },
        { name: 'shipment_number', type: 'integer' },
      ],
    });
    database.collection({
      name: 'transport_runs',
      timestamps: false,
      fields: [
        { name: 'vehicle_id', type: 'bigInt' },
        { name: 'run_number', type: 'integer' },
        {
          name: 'shipments',
          type: 'belongsToMany',
          target: 'shipments',
          through: 'transport_run_shipments',
          foreignKey: 'transport_run_id',
          otherKey: 'shipment_id',
        },
      ],
    });
    database.collection({
      name: 'transport_run_shipments',
      timestamps: false,
      fields: [
        { name: 'transport_run_id', type: 'bigInt' },
        { name: 'shipment_id', type: 'bigInt' },
      ],
    });
    database.collection(sectionRules);
    database.collection(folderCollection);
    database.collection(documentCollection);
    await database.sync();
    const plugin = { db: database } as unknown as Plugin;
    const rules = new NocoBaseDocumentSectionRules(plugin);
    const access = new NocoBaseProcessDocumentAccess(plugin, new DocumentSectionAccess(rules));
    const scopes = new DocumentScopeService(new NocoBaseProcessDocumentsRepository(plugin), access, rules);
    const download = new DownloadProcessDocument(scopes, {
      open,
      store: vi.fn(),
      delete: vi.fn(),
      enqueueDeletion: vi.fn(),
      enqueuePrefixDeletion: vi.fn(),
    });
    const records = { open: vi.fn() };
    links = new DocumentLinks(
      scopes,
      download,
      records,
      records,
      async () => ({ kind: 'text', text: 'Просмотр' }),
      (value) => createHash('sha256').update(value).digest('hex'),
    );
    journal = new ReadDocumentAccessJournal(new NocoBaseAccessJournalCatalog(plugin), rules);
    search = new SearchCatalogDocuments(
      (person, request) => new NocoBaseCatalogSearch(database, scopes, access, person, request),
      createCatalogSearchCursorCodec('catalog-test'),
    );
    await database.sequelize.query(`
      CREATE TABLE users (id bigint PRIMARY KEY, nickname text, username text);
      CREATE TABLE vehicles (id bigint PRIMARY KEY, registration_number text);
      CREATE TABLE logistics_trip_memberships (transport_run_id bigint, trip_number integer);
      CREATE TABLE logistics_process_dates (trip_number integer, created_at timestamptz);
      CREATE TABLE logistics_process_cards (trip_number integer, shipment_id bigint, card_number integer);
      INSERT INTO users VALUES (4, 'Менеджер', 'manager');
      insert into our_companies (id, name, is_active, "createdAt", "updatedAt") values
        (10, 'Альфа', true, now(), now()), (11,'Бета',false,now(),now());
      insert into process_document_folders (id, company_id, company_area, title, "createdAt", "updatedAt",access_grants) values
        (21,10,'company','Акты_1',now(),now(),null),
        (22,11,'company','Акты_1',now(),now(),'{"rules":[{"kind":"role","subject":"manager","rights":{"read":false}}]}');
      insert into process_documents (id, company_id, company_area, folder_id, title, original_filename, storage_key,"createdAt","updatedAt") values
        (41,10,'company',21,'Акт_1.pdf','doc.pdf','folder/doc1',now(),now()),
        (42,11,'company',22,'Акт_1.pdf','doc.pdf','folder/doc2',now(),now());
    `);
    await rules.save('company', null, [{ kind: 'role', subject: 'manager', rights: { read: true } }]);
  });
  afterAll(async () => {
    if (!database) return;
    try {
      await database.sequelize.query('drop schema if exists ' + schema + ' cascade');
    } finally {
      await database.close();
    }
  });

  it('проверяет доступ к папке каждой компании и не открывает одноимённый документ вместо исходного', async () => {
    const source = reference('41');
    const info = await links.describe(source, actor);
    expect(info?.name).toBe('Акт_1.pdf');
    await expect(links.describe(reference('42'), actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    const root = { ...actor, isRoot: true };
    const second = await links.describe(reference('42'), root);
    expect(second?.name).toBe(info?.name);
    expect(await links.download(reference('42'), root, info?.fingerprint ?? '')).toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });

  it('объединяет совпадающие пути в журнале и сохраняет локальный запрет', async () => {
    const result = await journal.execute({ ...actor, isRoot: true });
    expect(result.companies).toHaveLength(2);
    expect(result.patterns.filter(({ path }) => path[0] === 'Акты_1')).toMatchObject([{ matchCount: 2 }]);
    expect(result.folders.find(({ id }) => id === '22')?.grants).toMatchObject({
      rules: [{ rights: { read: false } }],
    });
  });
  it('проверяет папку и файл при поиске по имени, компании и пути', async () => {
    const lookup = (query: string) => search.execute({ path: [], includeFolders: true, query }, actor);
    const result = await lookup('Акт');
    expect(result.rows.map((row) => [row.id, row.target.kind])).toEqual([
      ['21', 'folder'],
      ['41', 'scoped'],
    ]);
    expect((await lookup('Альфа / Акт_1.pdf')).rows.map((row) => row.id)).toEqual(['41']);
    expect((await lookup('Бета Акт')).rows).toEqual([]);
    expect((await lookup('Акт%')).rows).toEqual([]);
  });

  it('группирует по сохранённой дате процесса, исключает чужие и отвязанные ДТ и находит общую ДТ один раз', async () => {
    await database.sequelize.query(`
      INSERT INTO vehicles VALUES (1,'А123ВС'),(2,'В456АА');
      INSERT INTO transport_runs(id,vehicle_id,run_number) VALUES (70,1,87),(71,2,88),(72,2,89),(73,2,90);
      INSERT INTO shipments(id,company_id,shipment_number) VALUES (80,10,1042),(81,11,1043),(82,10,1044);
      ALTER TABLE transport_runs ADD COLUMN IF NOT EXISTS "createdAt" timestamptz,
        ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz, ADD COLUMN IF NOT EXISTS "updatedById" bigint;
      ALTER TABLE shipments ADD COLUMN IF NOT EXISTS "createdAt" timestamptz,
        ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz, ADD COLUMN IF NOT EXISTS "updatedById" bigint;
      UPDATE transport_runs SET "createdAt"='2026-11-01 01:00+00', "updatedAt"='2026-11-01 02:00+00', "updatedById"=4 WHERE id=70;
      UPDATE shipments SET "createdAt"='2026-11-02 01:00+00', "updatedAt"='2026-11-02 02:00+00', "updatedById"=4 WHERE id=80;
      INSERT INTO transport_run_shipments(transport_run_id,shipment_id,"createdAt","updatedAt") VALUES (70,80,now(),now()),(71,80,now(),now()),(71,81,now(),now()),(72,81,now(),now());
      INSERT INTO logistics_trip_memberships VALUES (70,1),(71,1),(72,1);
      INSERT INTO logistics_process_dates VALUES (1,'2026-10-31 14:01:00+00');
      INSERT INTO logistics_process_cards VALUES (1,80,1),(1,81,2),(1,82,3);
      INSERT INTO process_documents(id, shipment_id, title, original_filename, storage_key, "createdAt","updatedAt")
      VALUES(43,80,'Инвойс.pdf','doc.pdf','folder/doc3',now(),now()), (44,81,'Инвойс.pdf','doc.pdf','folder/doc4',now(),now());
    `);
    const plugin = { db: database } as unknown as Plugin;
    const rules = new NocoBaseDocumentSectionRules(plugin);
    const access = new NocoBaseProcessDocumentAccess(plugin, new DocumentSectionAccess(rules));
    const catalog = new ReadCompanyFileCatalog(
      new NocoBaseCompanyFileCatalog(database, { getFileStream: vi.fn() }),
      access,
    );
    expect(await catalog.processFolders(actor)).toEqual([]);
    await rules.save('ved', null, [{ kind: 'role', subject: 'manager', rights: { read: true } }]);
    await rules.save('ved', '11', [{ kind: 'role', subject: 'manager', rights: { read: false } }]);
    const tree = await catalog.processFolders(actor);
    expect(tree).toMatchObject([
      {
        title: '2026',
        children: [
          {
            title: 'Ноябрь',
            children: [
              {
                title: 'Процесс №1',
                createdAt: '2026-10-31T14:01:00.000Z',
                items: [
                  {
                    title: 'ТС №87 - А123ВС',
                    createdAt: '2026-11-01T01:00:00.000Z',
                    updatedAt: '2026-11-01T02:00:00.000Z',
                    updatedByName: 'Менеджер',
                    cards: [
                      {
                        id: '80',
                        title: 'ДТ №1',
                        createdAt: '2026-11-02T01:00:00.000Z',
                        updatedAt: '2026-11-02T02:00:00.000Z',
                        updatedByName: 'Менеджер',
                      },
                    ],
                  },
                  { title: 'ТС №88 - В456АА', cards: [{ id: '80', title: 'ДТ №1' }] },
                ],
              },
            ],
          },
        ],
      },
      { title: 'Карточки ДТ без ТС', cards: [{ id: '82' }] },
    ]);
    const result = await search.execute({ path: [], includeFolders: true, query: 'Инвойс' }, actor);
    expect(result.rows.map((row) => row.id)).toEqual(['43']);
    expect(result.rows[0].nodes.map(catalogNodeTitle)).toEqual([
      'ВЭД',
      '2026',
      'Ноябрь',
      'Процесс №1',
      'ТС №87 - А123ВС',
      'ДТ №1',
    ]);
    const second = await search.execute(
      {
        path: ['ved', 'processGroup:2026', 'processGroup:2026-11', 'processGroup:process-1', 'run:71'],
        includeFolders: true,
        query: 'Инвойс',
      },
      actor,
    );
    expect(second.rows.map(({ id }) => id)).toEqual(['43']);
    expect(second.rows[0].nodes.map(catalogNodeTitle).slice(-2)).toEqual(['ТС №88 - В456АА', 'ДТ №1']);
    expect((await catalog.processFolders({ ...actor, isRoot: true })).map(({ title }) => title)).toContain(
      'ТС без процесса',
    );
    const manager = { kind: 'role' as const, subject: 'manager' };
    const reader = { kind: 'role' as const, subject: 'reader', rights: { read: true } };
    const observer = { ...actor, roles: ['observer'] };
    const previousAccess = await catalogAccessRevision(database, actor);
    const observerAccess = await catalogAccessRevision(database, observer);
    await database.sequelize.transaction(async (transaction) => {
      await rules.saveVed('process:1', [reader], [], transaction);
      await rules.saveVed('run:71', [{ ...manager, rights: { read: false } }], [], transaction);
      await rules.saveVed('shipment:81', [{ ...reader, rights: { read: false } }], [], transaction);
    });
    expect(await catalogAccessRevision(database, actor)).not.toBe(previousAccess);
    expect(await catalogAccessRevision(database, observer)).toBe(observerAccess);
    const scopedActor = { ...actor, roles: ['reader'] };
    const settings = await journal.execute({ ...actor, isRoot: true });
    expect(settings.ved?.rows).toContainEqual({
      processNumber: 1,
      runId: '70',
      runTitle: 'ТС №87 - А123ВС',
      shipmentId: '80',
      shipmentTitle: 'ДТ №1',
      companyId: '10',
    });
    expect(settings.ved?.rules.map((entry) => entry.target)).toEqual(['process:1', 'run:71', 'shipment:81']);
    expect((await access.sectionPermissions(null, scopedActor)).sections.ved).toBe(true);
    expect((await catalog.list({ kind: 'companies' }, 1, scopedActor)).rows).toEqual([]);
    await expect(access.assertAccess('80', 'read', scopedActor)).resolves.toBeUndefined();
    await expect(access.assertAccess('80', 'download', scopedActor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(access.assertAccess('80', 'read', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    const lookup = (person: typeof actor) =>
      search.execute({ path: [], includeFolders: true, query: 'Инвойс' }, person);
    expect((await lookup(actor)).rows).toEqual([]);
    expect((await lookup(scopedActor)).rows.map((row) => row.id)).toEqual(['43']);
    const scopedTree = await catalog.processFolders(scopedActor);
    expect(scopedTree).toHaveLength(1);
    expect(
      scopedTree[0].children?.[0].children?.[0].items?.flatMap((item) => item.cards?.map((card) => card.id) ?? []),
    ).toEqual(['80', '80']);
    const invoice = reference('43');
    const link = await links.describe(invoice, scopedActor);
    expect(link).toMatchObject({ name: 'Инвойс.pdf', canDownload: false });
    const version = link?.fingerprint ?? '';
    await expect(links.describe(invoice, actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(links.download(invoice, scopedActor, version)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    expect(open).not.toHaveBeenCalled();
    expect(await links.protectedPreview(invoice, scopedActor, version)).toEqual({ kind: 'text', text: 'Просмотр' });
    expect(open).toHaveBeenCalledWith('folder/doc3');
    await database.sequelize.query('DELETE FROM logistics_trip_memberships WHERE trip_number=1');
    await expect(links.protectedPreview(invoice, scopedActor, version)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    expect(open).toHaveBeenCalledOnce();
    expect((await access.sectionPermissions(null, scopedActor)).sections.ved).toBe(false);
    await expect(
      database.sequelize.transaction((transaction) =>
        rules.saveVed('process:1', [{ ...reader, rights: { read: false } }], [reader], transaction),
      ),
    ).rejects.toMatchObject({ code: 'OWNER_NOT_FOUND' });
    await database.sequelize.transaction((transaction) => rules.saveVed('process:1', [], [reader], transaction));
    const updated = await journal.execute({ ...actor, isRoot: true });
    expect(updated.ved?.rules.some(({ target }) => target === 'process:1')).toBe(false);
  });

  it('показывает автора сетевого файла в поиске с учётом способа его добавления', async () => {
    database.collection({ name: 'users', timestamps: false });
    await database.sequelize.query(`
      ALTER TABLE process_documents ADD COLUMN IF NOT EXISTS "createdById" bigint;
      ALTER TABLE process_document_folders ADD COLUMN IF NOT EXISTS "createdById" bigint;
      INSERT INTO process_documents (id, company_id, company_area, folder_id, title, original_filename, storage_key, "createdById", "createdAt", "updatedAt") VALUES
        (45,10,'company',21,'Сетевой1.pdf','doc.pdf','smb:45',null,now(),now()),
        (46,10,'company',21,'Сетевой2.pdf','doc.pdf','smb:46',4,now(),now());
    `);
    const result = await search.execute({ path: [], includeFolders: true, query: 'Сетевой' }, actor);
    expect(result.rows.map(({ id, author }) => [id, author])).toEqual([
      ['46', 'Менеджер'],
      ['45', 'Система'],
    ]);
  });
});
