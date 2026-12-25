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
import { ReadCatalogFolderSizes } from '../../../application/ReadCatalogFolderSizes';
import { DocumentSectionAccess } from '../../../application/DocumentSectionAccess';
import type { DocumentAccessRule, DocumentSection } from '../../../../contracts/processDocuments';
import { readRecordFile } from '../catalogAttachment';
import { NocoBaseFolderSizeReader } from '../NocoBaseFolderSizeReader';
import { NocoBasePermitCatalog } from '../NocoBasePermitCatalog';
import { NocoBaseProcessDocumentAccess } from '../NocoBaseProcessDocumentAccess';
import { permitArchive } from '../permitArchive';

describe('Файлы разрешительных документов компании', () => {
  const can = vi.fn(() => null);
  const actor = { userId: '4', roles: ['certifier'], isRoot: false, authorizationContext: { can } };
  const stream = vi.fn(async () => ({ stream: Readable.from('PDF') }));
  let canDownload: boolean;
  let db: Database;
  let catalog: ReadPermitCatalog;
  let access: NocoBaseProcessDocumentAccess;
  const restrictions = new Map<DocumentSection, DocumentAccessRule[]>();
  beforeEach(async () => {
    vi.clearAllMocks();
    restrictions.clear();
    canDownload = true;
    db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    db.collection({ name: 'our_companies', fields: [] });
    db.collection({ name: 'users', fields: ['nickname', 'username'].map((name) => ({ name, type: 'string' })) });
    db.collection({
      name: 'attachments',
      fields: [
        ...['title', 'filename', 'extname', 'path'].map((name) => ({ name, type: 'string' })),
        { name: 'size', type: 'integer' },
        { name: 'meta', type: 'json' },
        { name: 'createdBy', type: 'belongsTo', target: 'users' },
        { name: 'updatedBy', type: 'belongsTo', target: 'users' },
      ],
    });
    db.collection({
      name: 'permit_documents',
      fields: [
        ...['status', 'workspace_section', 'document_type', 'title'].map((name) => ({ name, type: 'string' })),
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
      read: async (section, company) => {
        if (!company) return restrictions.get(section) ?? [];
        if (section !== 'permits') return [];
        return [
          {
            kind: 'role',
            subject: 'certifier',
            rights: { read: company === '10', download: canDownload, write: true, delete: true },
          },
        ];
      },
      save: vi.fn(),
    });
    access = new NocoBaseProcessDocumentAccess({ db } as Plugin, sections);
    catalog = new ReadPermitCatalog(new NocoBasePermitCatalog(db, { getFileStream: stream }), access);
  });
  afterEach(async () => db.close());

  it('проверяет разрешительный документ в транзакции пересылки, включая привязку к компании', async () => {
    const metadata = new ReadPermitCatalog(new NocoBasePermitCatalog(db, 'metadata'), access);
    await db.sequelize.transaction(async (tx) => {
      const queries = vi.spyOn(db.sequelize, 'query');
      try {
        await expect(metadata.open('10', '50', '60', actor, 'download', tx)).resolves.toMatchObject({
          filename: 'Скан.pdf',
        });
        await expect(metadata.open('10', '50', '61', actor, 'read', tx)).rejects.toMatchObject({
          code: 'DOCUMENT_NOT_FOUND',
        });
        expect(queries.mock.calls.every(([, options]) => options?.transaction === tx)).toBe(true);
      } finally {
        queries.mockRestore();
      }
    });
  });

  it('показывает дерево, список и содержимое по праву раздела без ACL карточки и общей коллекции вложений', async () => {
    const folders = await catalog.folders('10', actor);
    expect(folders[0].children?.[0].children?.[0]).toMatchObject({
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

  it('после переноса действующего документа в архив скрывает папку, вложения и их размер, в том числе при объединении ролей', async () => {
    const user = { ...actor, roles: ['certifier', 'viewer'], authorizationContext: { can: () => ({}) } };
    restrictions.set('permitsArchive', [
      { kind: 'role', subject: 'certifier', rights: { read: false } },
      { kind: 'role', subject: 'viewer', rights: { read: true } },
    ]);
    const archive = permitArchive(db, { getFileStream: stream }, access);
    const file = (await archive('50', user)).entries[0];
    if (file.kind !== 'file') throw new Error('Вложение отсутствует.');
    await db.getRepository('permit_documents').update({ filterByTk: 50, values: { workspace_section: 'archived' } });
    expect((await catalog.folders('10', user)).map(({ id }) => id)).toEqual(['active', 'resumed']);
    const denied = { code: 'DOCUMENT_ACCESS_DENIED' };
    await expect(catalog.files('10', '50', user)).rejects.toMatchObject(denied);
    await expect(catalog.open('10', '50', '60', user, 'read')).rejects.toMatchObject(denied);
    await expect(catalog.open('10', '50', '60', user)).rejects.toMatchObject(denied);
    await expect(archive('50', user)).rejects.toMatchObject(denied);
    await expect(file.open()).rejects.toMatchObject(denied);
    expect(stream).not.toHaveBeenCalled();
    await expect(access.attachmentPermissions('permits', '50', user)).resolves.toEqual({
      canRead: false,
      canWrite: false,
      canDownload: false,
      canDelete: false,
    });
    const sizes = new ReadCatalogFolderSizes(
      { batch: async () => new Map() },
      new NocoBaseFolderSizeReader(db),
      (company, current) => access.sectionPermissions(company, current),
    );
    expect(await sizes.company('10', user)).toEqual({ 'permit:52': 3, 'permits:10': 3 });
  });

  it('учитывает возобновление раньше статуса и сохраняет предпросмотр при запрете изменений и скачивания', async () => {
    const user = { ...actor, authorizationContext: { can: () => ({}) } };
    restrictions.set('permitsRenewed', [
      { kind: 'role', subject: 'certifier', rights: { download: false, write: false, delete: false } },
    ]);
    await db.getRepository('permit_documents').update({
      filterByTk: 50,
      values: { workspace_section: 'resumed', status: 'suspended' },
    });
    expect((await catalog.files('10', '50', user))[0].canDownload).toBe(false);
    expect((await catalog.files('10', '52', user))[0].canDownload).toBe(true);
    await expect(catalog.open('10', '50', '60', user)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(catalog.open('10', '50', '60', user, 'read')).resolves.toMatchObject({ filename: 'Скан.pdf' });
    for (const operation of ['download', 'write', 'delete'] as const) {
      await expect(access.assertAttachmentSection('permits', '50', operation, user)).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_DENIED',
      });
    }
    await db.sequelize.transaction(async (transaction) => {
      await expect(access.assertPermitUpload('50', user, transaction)).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_DENIED',
      });
    });
  });

  it('перепроверяет папку под блокировкой перед чтением файла', async () => {
    const section = await access.permitCatalogSection('10', '50', actor);
    await db.getRepository('permit_documents').update({ filterByTk: 50, values: { status: 'terminated' } });
    const reader = new NocoBasePermitCatalog(db, { getFileStream: stream });
    await expect(reader.open('10', '50', '60', section)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(stream).not.toHaveBeenCalled();
  });

  it('даёт сертификатчику предпросмотр без доступа к оригиналу', async () => {
    canDownload = false;
    await db.getRepository('users').create({ values: { id: 1, username: 'editor', nickname: 'Редактор' } });
    await db.getRepository('attachments').update({ filterByTk: 60, values: { updatedById: 1 } });
    expect((await catalog.files('10', '50', actor))[0]).toMatchObject({
      canDownload: false,
      updatedByName: 'Редактор',
      updatedAt: expect.any(String),
    });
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
