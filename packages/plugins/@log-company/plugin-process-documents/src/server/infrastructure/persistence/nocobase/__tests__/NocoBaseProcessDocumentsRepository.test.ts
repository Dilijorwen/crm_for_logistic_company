/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { expect, it } from 'vitest';
import { NocoBaseProcessDocumentsRepository } from '../NocoBaseProcessDocumentsRepository';
import AddFileProperties from '../../../../migrations/20261217010000-document-file-properties';

it('показывает создателя и редактора файла и папки отдельно после переименования', async () => {
  const db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
  try {
    const repository = new NocoBaseProcessDocumentsRepository({ db } as unknown as Plugin);
    await db.sequelize.query('create table users (id text primary key, nickname text, username text)');
    await db.sequelize.query("insert into users values ('1', 'Создатель', 'one'), ('2', '', 'Редактор')");
    const fields = `id text primary key, title text, shipment_id text, "createdById" text, "updatedById" text,
                    "createdAt" text, "updatedAt" text`;
    await db.sequelize.query(`create table process_documents (${fields}, folder_id text)`);
    await db.sequelize.query(`create table process_document_folders (${fields}, parent_folder_id text)`);
    await db.sequelize.query(
      `insert into process_documents values ('7','Акт.pdf','42','1','1','2025-01-01','2025-01-01','8')`,
    );
    await db.sequelize.query(
      `insert into process_document_folders values ('8','Акты','42','1','1','2025-01-01','2025-01-01',null)`,
    );
    const scope = { mode: 'shipment', shipmentId: '42' } as const;
    await repository.withTransaction(async (tx) => {
      await repository.renameEntry('folder', '8', 'Отчёты', '2', tx);
      await repository.renameEntry('file', '7', 'Отчёт.pdf', '2', tx);
    });
    const authors = { author: 'Создатель', updatedByName: 'Редактор', createdAt: '2025-01-01' };
    const folders = await repository.listFolders(scope, null);
    const files = await repository.listDocuments(scope, '8');
    expect(folders).toMatchObject([{ ...authors, title: 'Отчёты' }]);
    expect(files).toMatchObject([{ ...authors, title: 'Отчёт.pdf' }]);
    expect(await repository.findFolderById('8', undefined, true)).toMatchObject(authors);
    for (const entry of [...folders, ...files]) {
      expect(entry.updatedAt).toBeTruthy();
      expect(entry.updatedAt).not.toEqual(entry.createdAt);
    }
    await db.sequelize.query("delete from users where id = '2'");
    expect(await repository.listDocuments(scope, '8')).toMatchObject([{ author: 'Создатель', updatedByName: '' }]);
  } finally {
    await db.close();
  }
});

it('добавляет свойства к существующим документам и откатывает изменение целиком', async () => {
  const db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
  try {
    const repository = new NocoBaseProcessDocumentsRepository({ db } as unknown as Plugin);
    await db.sequelize.query('create table process_documents (id text primary key, title text, storage_key text)');
    await db.sequelize.query("insert into process_documents values ('7','Акт.txt','smb:7')");
    const migration = new AddFileProperties({
      db,
      sequelize: db.sequelize,
      queryInterface: db.sequelize.getQueryInterface(),
    });
    await migration.up();
    const migrated = await repository.findDocumentById('7');
    if (!migrated) throw new Error('Документ не найден после миграции.');
    expect(migrated.fileProperties).toBeUndefined();
    const properties = { attributes: 32, created: '2026-12-17T01:55:00.000Z' };
    await repository.withTransaction((tx) => repository.updateFileProperties('7', properties, tx));
    await migration.up();
    await expect(
      repository.withTransaction(async (tx) => {
        await repository.updateFileProperties('7', { attributes: 2 }, tx);
        await repository.updateFileProperties('8', {}, tx);
      }),
    ).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    expect(await repository.findDocumentById('7')).toMatchObject({
      fileProperties: properties,
      title: 'Акт.txt',
      storageKey: 'smb:7',
    });
  } finally {
    await db.close();
  }
});

it('проверяет сетевые файлы только в нужной ветке и сохраняет метаданные в транзакции', async () => {
  const db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
  try {
    const repository = new NocoBaseProcessDocumentsRepository({ db } as unknown as Plugin);
    await db.sequelize.query(
      'create table process_document_folders (id text, parent_folder_id text, shipment_id text)',
    );
    await db.sequelize.query(`create table process_documents (
      id text, folder_id text, shipment_id text, storage_key text, title text, file_size integer, mime_type text, "updatedAt" timestamp
    )`);
    await db.sequelize.query(
      `insert into process_document_folders values ('1',null,'42'), ('2','1','42'), ('3',null,'42')`,
    );
    await db.sequelize.query(`insert into process_documents (id,folder_id,shipment_id,storage_key)
      values ('4','2','42','smb:4'), ('5','3','42','minio-file'), ('6','3','43','smb:6')`);
    const scope = { mode: 'shipment', shipmentId: '42' } as const;
    await repository.withTransaction(async (tx) => {
      expect(await repository.hasSharedDocuments(scope, null, tx)).toBe(true);
      expect(await repository.hasSharedDocuments(scope, '1', tx)).toBe(true);
      expect(await repository.hasSharedDocuments(scope, '2', tx)).toBe(true);
      expect(await repository.hasSharedDocuments(scope, '3', tx)).toBe(false);
      await repository.updateDocumentMetadata(
        '4',
        {
          fileSize: 123,
          mimeType: 'text/plain',
          title: 'Документ.txt',
          updatedAt: new Date(5000),
        },
        tx,
      );
    });
    const [rows] = await db.sequelize.query("select * from process_documents where id = '4'");
    expect(rows).toMatchObject([
      { title: 'Документ.txt', file_size: 123, mime_type: 'text/plain', storage_key: 'smb:4' },
    ]);
  } finally {
    await db.close();
  }
});
