/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomUUID } from 'node:crypto';
import { Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const run = process.env.PROCESS_DOCUMENTS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

describe.runIf(run)('Окна компаний и права в PostgreSQL', () => {
  const schema = 'catalog_test_' + randomUUID().replaceAll('-', '');
  const actor = { userId: '4', roles: ['manager'], isRoot: false, authorizationContext: {} };
  let database: Database;
  let search: SearchCatalogDocuments;
  let journal: ReadDocumentAccessJournal;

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
    database.collection(sectionRules);
    database.collection(folderCollection);
    database.collection(documentCollection);
    await database.sync();
    const plugin = { db: database } as unknown as Plugin;
    const rules = new NocoBaseDocumentSectionRules(plugin);
    const access = new NocoBaseProcessDocumentAccess(plugin, new DocumentSectionAccess(rules));
    const scopes = new DocumentScopeService(new NocoBaseProcessDocumentsRepository(plugin), access, rules);
    journal = new ReadDocumentAccessJournal(new NocoBaseAccessJournalCatalog(plugin), rules);
    search = new SearchCatalogDocuments(
      (person, request) => new NocoBaseCatalogSearch(database, scopes, access, person, request),
      createCatalogSearchCursorCodec('catalog-test'),
    );
    await database.sequelize.query(`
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
});
