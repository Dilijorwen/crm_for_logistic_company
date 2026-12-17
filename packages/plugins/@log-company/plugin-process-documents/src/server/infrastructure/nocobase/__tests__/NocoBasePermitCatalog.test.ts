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
import { ReadPermitCatalog } from '../../../application/ReadPermitCatalog';
import { DocumentSectionAccess } from '../../../application/DocumentSectionAccess';
import { readRecordFile } from '../catalogAttachment';
import { NocoBasePermitCatalog } from '../NocoBasePermitCatalog';
import { NocoBaseProcessDocumentAccess } from '../NocoBaseProcessDocumentAccess';

describe('Файлы разрешительных документов компании', () => {
  const can = vi.fn(() => null);
  const actor = { userId: '4', roles: ['certifier'], isRoot: false, authorizationContext: { can } };
  const stream = vi.fn(async () => ({ stream: Readable.from('PDF') }));
  let canDownload: boolean;
  let db: Database;
  let catalog: ReadPermitCatalog;
  beforeEach(async () => {
    vi.clearAllMocks();
    canDownload = true;
    db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    db.collection({ name: 'our_companies', fields: [] });
    db.collection({ name: 'users', fields: ['nickname', 'username'].map((name) => ({ name, type: 'string' })) });
    db.collection({
      name: 'attachments',
      fields: [
        ...['title', 'filename', 'extname', 'path'].map((name) => ({ name, type: 'string' })),
        { name: 'size', type: 'integer' },
        { name: 'createdBy', type: 'belongsTo', target: 'users' },
      ],
    });
    db.collection({
      name: 'permit_documents',
      fields: [
        ...['status', 'document_type', 'title'].map((name) => ({ name, type: 'string' })),
        { name: 'company_id', type: 'integer' },
        { name: 'internal_number', type: 'integer' },
        { name: 'documents', type: 'belongsToMany', target: 'attachments' },
      ],
    });
    await db.sync();
    for (const id of [10, 11]) await db.getRepository('our_companies').create({ values: { id } });
    for (const id of [60, 61])
      await db
        .getRepository('attachments')
        .create({ values: { id, title: 'Скан', filename: 'internal-key', extname: '.pdf', size: 3, path: 'private' } });
    for (const [id, company, attachment, type] of [
      [50, 10, 60, 'declaration_of_conformity'],
      [51, 11, 61, 'certificate_of_conformity'],
      [52, 10, 61, 'certificate_of_conformity'],
    ]) {
      await db.getRepository('permit_documents').create({
        values: {
          id,
          company_id: company,
          internal_number: 5,
          status: 'valid',
          document_type: type,
          title: `RU-${id}/2026`,
          documents: [attachment],
        },
      });
    }
    const sections = new DocumentSectionAccess({
      read: async (_section, company) =>
        company
          ? [{ kind: 'role', subject: 'certifier', rights: { read: company === '10', download: canDownload } }]
          : [],
      save: vi.fn(),
    });
    const access = new NocoBaseProcessDocumentAccess({ db } as Plugin, sections);
    catalog = new ReadPermitCatalog(
      new NocoBasePermitCatalog(db, { getFileStream: stream }),
      (companyId, currentActor) => access.catalogDownload('permits', companyId, currentActor),
      (companyId, currentActor) =>
        access.assertCompanyAccess({ mode: 'company', companyId, companyArea: 'permits' }, 'read', currentActor),
    );
  });
  afterEach(async () => db.close());

  it('показывает дерево, список и содержимое по праву раздела без ACL карточки и общей коллекции вложений', async () => {
    const folders = await catalog.folders('10', actor);
    expect(folders[0].children?.[0]).toMatchObject({
      title: '5',
      children: [
        { title: 'ДС — RU-50/2026', attachments: [50] },
        { title: 'СС — RU-52/2026', attachments: [52] },
      ],
    });
    const files = await catalog.files('10', '50', actor);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ id: '60', title: 'Скан.pdf', file_size: 3, attachmentOwnerId: '50' });
    expect(files[0]).not.toHaveProperty('path');
    expect(files[0]).not.toHaveProperty('filename');
    const result = await catalog.open('10', '50', '60', actor);
    expect(result.filename).toBe('Скан.pdf');
    expect(stream).toHaveBeenCalledTimes(1);
    expect(can).not.toHaveBeenCalled();
  });

  it('даёт сертификатчику предпросмотр без доступа к оригиналу', async () => {
    canDownload = false;
    expect((await catalog.files('10', '50', actor))[0].canDownload).toBe(false);
    await expect(catalog.open('10', '50', '60', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(stream).not.toHaveBeenCalled();
    await expect(catalog.open('10', '50', '60', actor, 'read')).resolves.toMatchObject({ filename: 'Скан.pdf' });
  });

  it('перед предпросмотром в карточке проверяет, что файл привязан к этой записи', async () => {
    await expect(readRecordFile(db, { getFileStream: stream }, 'permit_documents', '50', '61')).rejects.toMatchObject({
      code: 'DOCUMENT_NOT_FOUND',
    });
    expect(stream).not.toHaveBeenCalled();
    await expect(readRecordFile(db, { getFileStream: stream }, 'permit_documents', '50', '60')).resolves.toMatchObject({
      filename: 'Скан.pdf',
    });
    expect(stream).toHaveBeenCalledOnce();
  });

  it('учитывает запрет компании и принадлежность файла именно выбранной карточке', async () => {
    await expect(catalog.folders('11', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(catalog.files('11', '51', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(catalog.open('11', '51', '61', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(catalog.files('10', '51', actor)).rejects.toMatchObject({ code: 'OWNER_NOT_FOUND' });
    await expect(catalog.open('10', '51', '61', actor)).rejects.toMatchObject({ code: 'OWNER_NOT_FOUND' });
    await expect(catalog.open('10', '50', '61', actor)).rejects.toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
    expect(stream).not.toHaveBeenCalled();
  });
});
