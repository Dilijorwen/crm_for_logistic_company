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
