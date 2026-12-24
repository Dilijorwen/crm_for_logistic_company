/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { Context, Next } from '@nocobase/actions';
import { Database, type BelongsToManyRepository, type Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentScopeService } from '../../../application/DocumentScopeService';
import { ProcessDocumentsError } from '../../../domain/documents/DocumentErrors';
import type { PublishFormDocuments } from '../../../application/PublishFormDocuments';
import { TemporaryDocumentDrafts } from '../../../infrastructure/storage/TemporaryDocumentDrafts';
import { FORM_DOCUMENT_REMOVALS_HEADER } from '../../../../contracts/processDocuments';
import { FormDocumentDraftsController } from '../FormDocumentDraftsController';
import { PermitDocumentValidationHooks } from '../../../../../../plugin-permit-documents/src/server/interfaces/hooks/PermitDocumentValidationHooks';

describe('Сохранение записи с временными документами', () => {
  let db: Database;
  let root: string;
  let drafts: TemporaryDocumentDrafts;
  let save: (context: Context, next: Next) => Promise<void>;
  let stageMultipart: (context: Context, next: Next) => Promise<void>;
  let editFile: typeof stageMultipart;
  const upload = { execute: vi.fn() };
  const receipts = { claim: vi.fn(), watch: vi.fn() };
  const logger = { error: vi.fn(), warn: vi.fn() };
  const removeAttachment = vi.fn();
  const scopes = { assertShipmentFormAccess: vi.fn(), assertRunFormAccess: vi.fn(), assertCompanyFormAccess: vi.fn() };
  let shipmentPermissions: typeof stageMultipart;

  beforeEach(async () => {
    upload.execute.mockReset();
    receipts.claim.mockReset();
    receipts.watch.mockReset().mockImplementation(async (transaction: { finished?: string }) => ({
      transactionId: '23',
      readStatus: async () => (transaction.finished === 'commit' ? 'committed' : 'aborted'),
    }));
    logger.error.mockReset();
    removeAttachment.mockReset();
    scopes.assertShipmentFormAccess.mockReset();
    scopes.assertRunFormAccess.mockReset();
    scopes.assertCompanyFormAccess.mockReset();
    db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    db.collection({ name: 'shipments', fields: [{ name: 'title', type: 'string' }] });
    db.collection({
      name: 'transport_runs',
      fields: [{ type: 'belongsToMany', name: 'shipments', target: 'shipments', through: 'transport_run_shipments' }],
    });
    db.collection({ name: 'published_documents', fields: [{ name: 'title', type: 'string' }] });
    await db.sync();
    root = await mkdtemp(path.join(tmpdir(), 'form-documents-test-'));
    drafts = new TemporaryDocumentDrafts(root, () => undefined);
    const plugin = {
      db,
      app: {
        acl: { allow: vi.fn() },
        resourceManager: {
          define: ({
            actions,
          }: {
            actions: {
              stage: typeof stageMultipart;
              editFile: typeof editFile;
              shipmentPermissions: typeof shipmentPermissions;
            };
          }) => {
            stageMultipart = actions.stage;
            editFile = actions.editFile;
            shipmentPermissions = actions.shipmentPermissions;
          },
          use: (handler: typeof save) => {
            save = handler;
          },
        },
      },
    } as unknown as Plugin;
    new FormDocumentDraftsController(
      plugin,
      drafts,
      upload as unknown as PublishFormDocuments,
      scopes as unknown as DocumentScopeService,
      receipts,
      vi.fn(),
      removeAttachment,
      logger,
    ).register();
  });

  afterEach(async () => {
    await db.close();
    await rm(root, { recursive: true, force: true });
  });

  async function stage(recordId: string | null = null, resource: 'shipments' | 'transport_runs' = 'shipments') {
    return drafts.stage('1', { resource, recordId }, async (directory) => {
      const file = path.join(directory, 'file');
      await writeFile(file, 'hello');
      return { files: [{ path: file, size: 5, originalName: 'Контракты/Договор.txt', mimeType: 'text/plain' }] };
    });
  }
  function context(token: string, id?: string): Context {
    return {
      state: { currentUser: { id: 1 }, currentRole: 'root' },
      action: {
        actionName: id ? 'update' : 'create',
        resourceName: 'shipments',
        params: { values: { title: 'Карточка' }, ...(id && { filterByTk: id }) },
      },
      get: (header: string) => (header === 'X-Log-Company-Form-Documents' ? token : ''),
      status: 200,
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    } as unknown as Context;
  }

  it.each(['contracts', 'permit_documents'])(
    'связывает удаление с одной карточкой %s и транзакцией её сохранения',
    async (collection) => {
      db.collection({ name: collection, fields: [{ type: 'string', name: 'title' }] });
      await db.sync();
      const records = db.getRepository(collection);
      await records.create({ values: { id: 7, title: 'Исходное' } });
      const submit = (header: string) => {
        const request = context('', '7');
        request.action.resourceName = collection;
        request.get = (name: string) => (name === FORM_DOCUMENT_REMOVALS_HEADER ? header : '');
        return save(request, async () => {
          await records.update({ filterByTk: 7, values: { title: 'Сохранено' }, context: request });
        });
      };
      for (const invalid of [
        collection + ',8,documents:12',
        collection + ',7,documents:abc',
        collection + ',7,documents:0',
        'shipments,7,documents:12',
      ]) {
        await expect(submit(invalid)).rejects.toMatchObject({ status: 400 });
      }
      expect(removeAttachment).not.toHaveBeenCalled();
      const header = collection + ',7,documents:12,documents:12';
      removeAttachment.mockRejectedValueOnce(new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Удаление запрещено'));
      await expect(submit(header)).rejects.toMatchObject({ status: 403 });
      expect((await records.findOne()).get('title')).toBe('Исходное');
      const committed = vi.fn();
      removeAttachment.mockImplementationOnce(async (_target, _actor, _transaction, recordChange) => {
        recordChange({ rollback: vi.fn(), commit: committed });
      });
      await submit(header);
      expect(removeAttachment).toHaveBeenCalledTimes(2);
      expect(removeAttachment).toHaveBeenLastCalledWith(
        { collection, recordId: '7', field: 'documents', attachmentId: '12' },
        expect.objectContaining({ userId: '1' }),
        expect.anything(),
        expect.any(Function),
      );
      expect(committed).toHaveBeenCalledOnce();
      expect((await records.findOne()).get('title')).toBe('Сохранено');
      expect(upload.execute).not.toHaveBeenCalled();
    },
  );

  it.each(['shipments', 'our_companies', 'transport_runs'])(
    'проверяет цель удаления в редакторе %s',
    async (collection) => {
      if (collection === 'our_companies') {
        db.collection({ name: collection, fields: [{ type: 'string', name: 'title' }] });
        await db.sync();
      }
      const records = db.getRepository(collection);
      await records.create({ values: { id: 7 } });
      const submit = (items: string) => {
        const request = context('', '7');
        request.action.resourceName = collection;
        request.get = (name: string) => (name === FORM_DOCUMENT_REMOVALS_HEADER ? collection + ',7,' + items : '');
        return save(request, async () => {
          await records.update({ filterByTk: 7, values: { updatedAt: new Date() }, context: request });
        });
      };
      await expect(submit('documents:12')).rejects.toMatchObject({ status: 400 });
      expect(removeAttachment).not.toHaveBeenCalled();
      await expect(submit('file:12')).rejects.toMatchObject({ status: 409 });
      await expect(submit('folder:16:bad')).rejects.toMatchObject({ status: 400 });
      expect(removeAttachment).not.toHaveBeenCalled();
      const file = 'a'.repeat(64);
      const folder = 'b'.repeat(64);
      const entries = 'file:12:' + file + ',folder:16:' + folder;
      await submit(entries + ',file:12:' + file);
      expect(removeAttachment.mock.calls.map(([item]) => item)).toEqual([
        { collection, recordId: '7', field: 'file', attachmentId: '12', deletionVersion: file },
        { collection, recordId: '7', field: 'folder', attachmentId: '16', deletionVersion: folder },
      ]);
      expect(removeAttachment.mock.calls[0][2]).toBe(removeAttachment.mock.calls[1][2]);

      const restored: string[] = [];
      removeAttachment.mockImplementation(async ({ field }, _actor, _transaction, recordChange) => {
        recordChange({
          rollback: async () => {
            restored.push(field);
          },
          commit: vi.fn(),
        });
        if (field === 'folder') throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет права');
      });
      await expect(submit(entries)).rejects.toMatchObject({ status: 403 });
      expect(restored).toEqual(['folder', 'file']);
      for (const [code, status] of [
        ['DOCUMENT_ACCESS_CONFLICT', 409],
        ['DOCUMENT_NAME_CONFLICT', 409],
        ['DOCUMENT_SHARE_UNAVAILABLE', 503],
      ] as const) {
        removeAttachment.mockRejectedValueOnce(new ProcessDocumentsError(code, 'Папка изменилась.'));
        await expect(submit(entries)).rejects.toMatchObject({ status });
      }
      expect(await records.count()).toBe(1);
    },
  );

  it('принимает файл добровольного СС только из проверенного черновика с фактической привязкой', async () => {
    const resource = 'permit_documents';
    db.collection({ name: 'regulations', fields: [{ name: 'title', type: 'string' }] });
    db.collection({
      name: resource,
      fields: [
        ...[
          'title',
          'category',
          'document_type',
          'company_id',
          'valid_from',
          'valid_until',
          'product_information',
          'manufacturer_name',
          'manufacturer_address',
          'status',
          'sync_status',
        ].map((name) => ({ name, type: 'string' })),
        { name: 'technical_regulations', type: 'belongsToMany', target: 'regulations', through: 'permit_regulations' },
        { name: 'documents', type: 'belongsToMany', target: 'published_documents', through: 'permit_files' },
      ],
    });
    new PermitDocumentValidationHooks({ db } as unknown as Plugin, {
      clearTechnicalRegulations: vi.fn(),
      recordVoluntaryStatusChange: vi.fn(),
    }).register();
    await db.sync();
    const regulation = await db.getRepository('regulations').create({ values: { title: 'ТР' } });
    const values = {
      title: 'СС',
      category: 'voluntary',
      document_type: 'certificate_of_conformity',
      company_id: '1',
      valid_from: '2026-01-01',
      valid_until: '2099-12-31',
      product_information: 'Продукт',
      manufacturer_name: 'Завод',
      manufacturer_address: 'Адрес',
      technical_regulations: [regulation.get('id')],
      documents: [],
    };
    const permit = db.getRepository(resource);
    const stagePermit = (recordId: string | null) =>
      drafts.stage('1', { resource, recordId }, async (directory) => {
        const file = path.join(directory, 'file');
        await writeFile(file, 'hello');
        return { files: [{ path: file, size: 5, originalName: 'СС.txt', mimeType: 'text/plain' }] };
      });
    const batch = await stagePermit(null);
    const submit = (token: string, userId = 1, recordId?: string) => {
      const request = context(token, recordId);
      request.state.currentUser.id = userId;
      request.action.resourceName = resource;
      request.action.params.values = values;
      return save(request, async () => {
        if (recordId) await permit.update({ filterByTk: recordId, values, context: request });
        else await permit.create({ values, context: request });
      });
    };
    await expect(submit(batch.token, 2)).rejects.toMatchObject({ status: 403 });
    await expect(submit('')).rejects.toThrow('«Документы»');
    expect(upload.execute).not.toHaveBeenCalled();
    upload.execute.mockResolvedValueOnce(undefined);
    await expect(submit(batch.token)).rejects.toThrow('«Документы»');
    expect(upload.execute).toHaveBeenCalledOnce();
    expect(await permit.count()).toBe(0);
    upload.execute.mockImplementation(async ({ recordId }, { transaction }) => {
      const stored = await db.getRepository('published_documents').create({ values: { title: 'СС' }, transaction });
      await db
        .getRepository<BelongsToManyRepository>('permit_documents.documents', recordId)
        .add({ tk: [stored.get('id')], transaction });
    });
    await submit(batch.token);
    expect(await permit.count()).toBe(1);
    const recordId = String((await permit.findOne()).get('id'));
    const links = db.getRepository<BelongsToManyRepository>('permit_documents.documents', recordId);
    const old = await links.findOne();
    const removal = context('', recordId);
    removal.action.resourceName = resource;
    removal.get = (name: string) =>
      name === FORM_DOCUMENT_REMOVALS_HEADER ? resource + ',' + recordId + ',documents:' + old.get('id') : '';
    removeAttachment.mockImplementationOnce(async ({ attachmentId }, _actor, transaction) => {
      await links.remove({ tk: attachmentId, transaction });
    });
    await expect(
      save(removal, async () => {
        await permit.update({ filterByTk: recordId, values: { title: values.title }, context: removal });
      }),
    ).rejects.toThrow('«Документы»');
    expect(removeAttachment).toHaveBeenCalledOnce();
    expect(await links.count()).toBe(1);
    const replacement = await stagePermit(recordId);
    await expect(submit(replacement.token, 1, '999')).rejects.toMatchObject({ status: 403 });
    await submit(replacement.token, 1, recordId);
    expect(await links.count()).toBe(1);
    expect((await links.findOne()).get('id')).not.toBe(old.get('id'));
    expect(await readdir(root)).toEqual([]);
  });

  it('проверяет владельца и параметры при изменении файла черновика', async () => {
    const batch = await stage();
    const data = { token: batch.token, fileId: batch.files[0].id, title: 'Новое имя' };
    const edit = (body: unknown, userId = 1) =>
      ({
        ...context(''),
        method: 'POST',
        state: { currentUser: { id: userId }, currentRole: 'root' },
        request: { body },
      }) as unknown as Context;
    await expect(editFile(edit(data, 2), vi.fn())).rejects.toMatchObject({ status: 403 });
    await expect(editFile(edit({ ...data, fileId: '../test' }), vi.fn())).rejects.toMatchObject({ status: 400 });
    const rename = edit(data);
    await editFile(rename, vi.fn());
    expect(rename.body).toMatchObject({ batch: { files: [{ name: 'Контракты/Новое имя.txt' }] } });
    const remove = edit({ ...data, title: null });
    await editFile(remove, vi.fn());
    expect(remove.body).toEqual({ batch: null });
    expect(await readdir(root)).toEqual([]);
    expect(upload.execute).not.toHaveBeenCalled();
  });

  it('скрывает папки и отклоняет загрузку до записи во временное хранилище при запрете ВЭД', async () => {
    scopes.assertShipmentFormAccess.mockRejectedValue(
      new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа'),
    );
    const request = {
      ...context(''),
      method: 'POST',
      query: { resource: 'shipments', companyId: '10' },
      can: () => true,
      state: { currentUser: { id: 1 }, currentRole: 'manager' },
    } as unknown as Context;

    await shipmentPermissions(request, vi.fn());
    expect(request.body).toEqual({ canRead: false, canWrite: false });
    expect(scopes.assertShipmentFormAccess).toHaveBeenCalledWith(
      null,
      '10',
      null,
      'read',
      expect.objectContaining({ roles: ['manager'], isRoot: false }),
    );
    await expect(stageMultipart(request, vi.fn())).rejects.toMatchObject({ status: 403 });
    expect(await readdir(root)).toEqual([]);
  });

  it('запрещает загрузку документов машины до создания временных файлов', async () => {
    scopes.assertRunFormAccess.mockImplementation(async (_id, _folder, operation) => {
      if (operation === 'write') throw new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа');
    });
    const request = {
      ...context(''),
      method: 'POST',
      query: { resource: 'transport_runs' },
      can: ({ resource }: { resource: string }) => resource === 'transport_runs',
      state: { currentUser: { id: 1 }, currentRole: 'manager' },
    } as unknown as Context;

    await shipmentPermissions(request, vi.fn());
    expect(request.body).toEqual({ canRead: true, canWrite: false });
    await expect(stageMultipart(request, vi.fn())).rejects.toMatchObject({ status: 403 });
    expect(scopes.assertRunFormAccess).toHaveBeenLastCalledWith(
      null,
      null,
      'write',
      expect.objectContaining({ roles: ['manager'] }),
    );
    expect(await readdir(root)).toEqual([]);
  });

  it('проверяет подпапку учредительных документов до приёма данных и передаёт её ID в черновик', async () => {
    db.collection({ name: 'our_companies', fields: [{ type: 'string', name: 'title' }] });
    await db.sync();
    const form = { resource: 'our_companies' as const, recordId: '42' };
    const boundary = 'company-folder-draft';
    const body = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="file.txt"\r\n` +
        `Content-Type: text/plain\r\n\r\nhello\r\n--${boundary}--\r\n`,
    );
    const req = Object.assign(new PassThrough(), {
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(body.length) },
    });
    req.end(body);
    const staged = {
      ...context(''),
      method: 'POST',
      req,
      query: { ...form, folderId: '60' },
      request: { length: body.length },
      can: () => true,
    } as unknown as Context;
    scopes.assertCompanyFormAccess.mockRejectedValueOnce(
      new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа к папке.'),
    );
    await expect(stageMultipart(staged, vi.fn())).rejects.toMatchObject({ status: 403 });
    expect(await readdir(root)).toEqual([]);
    await stageMultipart(staged, vi.fn());
    expect(scopes.assertCompanyFormAccess).toHaveBeenCalledWith('42', '60', expect.objectContaining({ userId: '1' }));
    const draft = drafts.acquire([staged.body.token], '1', form);
    expect(draft.destinations).toMatchObject([{ folderId: '60', files: [{ originalName: 'file.txt' }] }]);
    await draft.release();
  });

  it('сохраняет UTF-8 путь из 200 частей отдельно от заголовка файла', async () => {
    const boundary = 'document-draft-long-path';
    const filename = [...Array(199).fill('文'.repeat(200)), '表格.txt'].join('/');
    const body = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="filePaths"\r\n\r\n${JSON.stringify([filename])}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="upload"\r\n` +
        `Content-Type: text/plain\r\n\r\nhello\r\n--${boundary}--\r\n`,
    );
    const req = Object.assign(new PassThrough(), {
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(body.length) },
    });
    req.end(body);
    const staged = {
      ...context(''),
      method: 'POST',
      req,
      query: { resource: 'shipments', recordId: '42' },
      request: { length: body.length },
      can: () => true,
    } as unknown as Context;
    await stageMultipart(staged, vi.fn());
    expect(staged.body).toEqual({
      token: expect.any(String),
      files: [{ id: expect.any(String), name: filename, size: 5 }],
    });
  });

  it('принимает multipart с пустой папкой без файлов и сохраняет её только в черновике', async () => {
    const boundary = 'document-draft-test';
    const body = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="emptyFolders"\r\n\r\n["Скан/Архив"]\r\n--${boundary}--\r\n`,
    );
    const req = Object.assign(new PassThrough(), {
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(body.length) },
    });
    req.end(body);
    const staged = {
      ...context(''),
      method: 'POST',
      req,
      query: { resource: 'shipments', recordId: '42', folderId: 'folder-55' },
      request: { length: body.length },
      can: () => true,
    } as unknown as Context;
    await stageMultipart(staged, vi.fn());
    expect(staged.body).toEqual({ token: expect.any(String), files: [], emptyFolders: ['Скан/Архив'] });
    expect(upload.execute).not.toHaveBeenCalled();
    const draft = drafts.acquire([staged.body.token], '1', { resource: 'shipments', recordId: '42' });
    expect(draft.destinations).toEqual([{ folderId: 'folder-55', files: [], emptyFolders: ['Скан/Архив'] }]);
    await draft.release();
  });

  it('публикует файлы по отдельным ТС и карточкам в одной транзакции и позволяет повторить после ошибки', async () => {
    const first = await stage(null, 'transport_runs');
    const card = await stage();
    const last = await stage(null, 'transport_runs');
    const request = context(last.token);
    request.action.resourceName = 'transport_runs';
    request.action.params.workspaceUnified = true;
    request.action.params.values = [
      { _workspaceRunDocuments: [first.token] },
      { shipments: [{ title: 'Для второго ТС', _workspaceShipmentDocuments: [card.token] }] },
      { _workspaceRunDocuments: [last.token] },
    ];
    const runs = db.getRepository('transport_runs');
    const submit = () =>
      save(request, async () => {
        await runs.create({
          values: request.action.params.values,
          context: request,
          updateAssociationValues: ['shipments'],
        });
      });
    upload.execute
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Ошибка записи'));
    await expect(submit()).rejects.toThrow();
    expect(await runs.count()).toBe(0);
    expect(await db.getRepository('shipments').count()).toBe(0);
    upload.execute.mockClear();
    await submit();
    const rows = await runs.find({ sort: ['id'] });
    const shipment = await db.getRepository('shipments').findOne({});
    expect(rows).toHaveLength(3);
    expect(upload.execute.mock.calls.map(([input]) => [input.resource, input.recordId])).toEqual([
      ['transport_runs', String(rows[0].get('id'))],
      ['shipments', String(shipment.get('id'))],
      ['transport_runs', String(rows[2].get('id'))],
    ]);
  });

  it('привязывает черновики к своим новым поставкам при сохранении машины', async () => {
    const first = await stage();
    const second = await stage();
    expect(upload.execute).not.toHaveBeenCalled();
    const request = context('');
    request.action.resourceName = 'transport_runs';
    request.action.params.values = {
      shipments: [
        { title: 'Первая', _workspaceShipmentDocuments: [first.token] },
        { title: 'Вторая', _workspaceShipmentDocuments: [second.token] },
      ],
    };

    await save(request, async () => {
      await db.getRepository('transport_runs').create({
        values: request.action.params.values,
        context: request,
        updateAssociationValues: ['shipments'],
      });
    });

    const shipments: Model[] = await db.getRepository('shipments').find({ sort: ['id'] });
    expect(shipments).toHaveLength(2);
    expect(upload.execute.mock.calls.map(([input]) => input.recordId)).toEqual(
      shipments.map((row) => String(row.get('id'))),
    );
    expect(await readdir(root)).toEqual([]);
  });

  it('при отмене общей формы ТС и поставки проверяет транзакцию и возвращает каждое вложение один раз', async () => {
    const run = await stage(null, 'transport_runs');
    const card = await stage();
    const request = context(run.token);
    request.action.resourceName = 'transport_runs';
    request.action.params.values = { shipments: [{ title: 'Поставка', _workspaceShipmentDocuments: [card.token] }] };
    const status = vi.fn(async () => 'aborted');
    receipts.watch.mockResolvedValueOnce({ transactionId: '23', readStatus: status });
    const undo: string[] = [];
    upload.execute.mockImplementation(async ({ resource }, { onRollback }) => {
      onRollback(async () => {
        undo.push(resource);
        if (resource === 'transport_runs') throw new Error('test cleanup failure');
      });
    });
    await expect(
      save(request, () =>
        db.sequelize.transaction(async (transaction) => {
          await db.getRepository('transport_runs').create({
            values: request.action.params.values,
            context: request,
            updateAssociationValues: ['shipments'],
            transaction,
          });
          throw new Error('Отмена сохранения');
        }),
      ),
    ).rejects.toThrow('Отмена сохранения');
    expect(receipts.watch).toHaveBeenCalledOnce();
    expect(status).toHaveBeenCalledOnce();
    expect(undo).toEqual(['transport_runs', 'shipments']);
    expect(logger.error).toHaveBeenCalledOnce();
    expect(await readdir(root)).toHaveLength(2);
  });

  it('откатывает машину и поставки при сбое публикации черновика', async () => {
    const first = await stage();
    const second = await stage();
    const request = context('');
    request.action.resourceName = 'transport_runs';
    request.action.params.values = {
      shipments: [
        { title: 'Первая', _workspaceShipmentDocuments: [first.token] },
        { title: 'Вторая', _workspaceShipmentDocuments: [second.token] },
      ],
    };
    upload.execute
      .mockImplementationOnce(async (_input, outer) => {
        await db
          .getRepository('published_documents')
          .create({ values: { title: 'Документ' }, transaction: outer.transaction });
      })
      .mockRejectedValueOnce(new ProcessDocumentsError('FORM_DRAFT_BUSY', 'Сбой публикации'));

    await expect(
      save(request, async () => {
        await db.getRepository('transport_runs').create({
          values: request.action.params.values,
          context: request,
          updateAssociationValues: ['shipments'],
        });
      }),
    ).rejects.toMatchObject({ status: 409 });

    for (const resource of ['transport_runs', 'shipments', 'published_documents']) {
      expect(await db.getRepository(resource).count()).toBe(0);
    }
    expect(await readdir(root)).toHaveLength(2);
  });

  it('публикует файлы при успешном создании и удаляет временную копию после commit', async () => {
    const batch = await stage();
    expect(upload.execute).not.toHaveBeenCalled();
    upload.execute.mockImplementation(async (input, { transaction }) => {
      await db.getRepository('published_documents').create({
        values: { title: input.files[0].originalName },
        transaction,
      });
    });
    const request = context(batch.token);
    await save(request, async () => {
      await db.getRepository('shipments').create({ values: { title: 'Карточка' }, context: request });
    });
    const shipment = await db.getRepository('shipments').findOne();
    expect(shipment).toBeTruthy();
    expect(upload.execute).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'shipments', recordId: String(shipment.get('id')) }),
      expect.anything(),
    );
    expect(await db.getRepository('published_documents').count()).toBe(1);
    expect(await readdir(root)).toEqual([]);
  });

  it.each(['unknown', 'offline', 'lost-commit'])(
    'сохраняет обе копии при неопределённом исходе транзакции (%s)',
    async (mode) => {
      const records = db.getRepository('shipments');
      await records.create({ values: { id: 7, title: 'Карточка' } });
      const batch = await stage('7');
      const deferred = { rollback: vi.fn(), commit: vi.fn() };
      const undoUpload = vi.fn();
      receipts.watch.mockResolvedValueOnce({
        transactionId: '23',
        readStatus: async () => {
          if (mode !== 'unknown') throw new Error('test database unavailable');
          return 'unknown';
        },
      });
      removeAttachment.mockImplementationOnce(async (_target, _actor, _transaction, recordChange) =>
        recordChange(deferred),
      );
      upload.execute.mockImplementationOnce(async (_input, { onRollback }) => onRollback(undoUpload));
      const request = context(batch.token, '7');
      const get = request.get;
      request.get = (name: string) =>
        name === FORM_DOCUMENT_REMOVALS_HEADER ? 'shipments,7,file:12:' + 'a'.repeat(64) : get(name);
      await expect(
        save(request, async () => {
          await records.update({ filterByTk: 7, values: { title: 'Изменено' }, context: request });
          if (mode === 'lost-commit') throw new Error('test COMMIT connection lost');
        }),
      ).rejects.toMatchObject({ status: 503 });
      expect(deferred.commit).not.toHaveBeenCalled();
      expect(deferred.rollback).not.toHaveBeenCalled();
      expect(undoUpload).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledOnce();
      const retained = drafts.acquire([batch.token], '1', { resource: 'shipments', recordId: '7' });
      expect(retained.destinations[0].files).toHaveLength(1);
      await retained.release(false);
    },
  );

  it('сохраняет результат транзакции, если уже после записи вернулась ошибка HTTP', async () => {
    const records = db.getRepository('shipments');
    await records.create({ values: { id: 7, title: 'Карточка' } });
    const request = context('', '7');
    request.get = (name: string) =>
      name === FORM_DOCUMENT_REMOVALS_HEADER ? 'shipments,7,file:12:' + 'a'.repeat(64) : '';
    const deferred = { rollback: vi.fn(), commit: vi.fn() };
    removeAttachment.mockImplementationOnce(async (_target, _actor, _transaction, recordChange) =>
      recordChange(deferred),
    );
    await expect(
      save(request, async () => {
        await records.update({ filterByTk: 7, values: { title: 'Изменено' }, context: request });
        throw new Error('Сбой ответа');
      }),
    ).rejects.toThrow('Сбой ответа');
    expect(deferred.commit).toHaveBeenCalledOnce();
    expect(deferred.rollback).not.toHaveBeenCalled();
    expect((await records.findOne()).get('title')).toBe('Изменено');
  });

  it('прерывает повторную публикацию уже сохранённого черновика до записи файлов', async () => {
    const { token } = await stage();
    receipts.claim.mockRejectedValue(new ProcessDocumentsError('FORM_DRAFT_EXPIRED', 'Уже сохранён'));
    const request = context(token);
    await expect(
      save(request, async () => {
        await db.getRepository('shipments').create({ values: { title: 'Карточка' }, context: request });
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await db.getRepository('shipments').count()).toBe(0);
    expect(upload.execute).not.toHaveBeenCalled();
  });

  it('откатывает запись и файлы при сбое после публикации и сохраняет возможность повторить', async () => {
    const batch = await stage();
    const removeObject = vi.fn();
    upload.execute.mockImplementation(async (input, { transaction, onRollback }) => {
      await db
        .getRepository('published_documents')
        .create({ values: { title: input.files[0].originalName }, transaction });
      onRollback(removeObject);
    });
    const request = context(batch.token);
    await expect(
      save(request, async () => {
        db.once('shipments.afterSaveWithAssociations', () => {
          throw new Error('save failed');
        });
        await db.getRepository('shipments').create({ values: { title: 'Карточка' }, context: request });
      }),
    ).rejects.toThrow('save failed');
    expect(await db.getRepository('shipments').count()).toBe(0);
    expect(await db.getRepository('published_documents').count()).toBe(0);
    expect(removeObject).toHaveBeenCalledOnce();
    expect(await readdir(root)).toHaveLength(1);
    const retry = context(batch.token);
    await save(retry, async () => {
      await db.getRepository('shipments').create({ values: { title: 'Карточка' }, context: retry });
    });
    expect(await readdir(root)).toEqual([]);
  });

  it('блокирует преждевременное сохранение и не позволяет присоединить черновик к другой записи', async () => {
    const next = vi.fn();
    await expect(save(context('pending'), next)).rejects.toMatchObject({ status: 409 });
    const batch = await stage('10');
    await expect(save(context(batch.token, '11'), next)).rejects.toMatchObject({ status: 403 });
    expect(next).not.toHaveBeenCalled();
  });

  it('публикует черновик только при обновлении выбранной записи', async () => {
    const card = await db.getRepository('shipments').create({ values: { title: 'Исходная карточка' } });
    const id = String(card.get('id'));
    const batch = await stage(id);
    const folderBatch = await drafts.stage(
      '1',
      { resource: 'shipments', recordId: id },
      async () => ({ files: [], emptyFolders: ['Архив'] }),
      'folder-55',
    );
    const request = context(`${batch.token},${folderBatch.token}`, id);
    upload.execute.mockResolvedValue({});
    await save(request, async () => {
      await db.getRepository('shipments').update({ filterByTk: id, values: { title: 'Обновлено' }, context: request });
    });
    expect(upload.execute).toHaveBeenCalledTimes(2);
    const [[rootUpload, outer], [nestedUpload, nestedOuter]] = upload.execute.mock.calls;
    expect(rootUpload.folderId).toBeUndefined();
    expect(nestedUpload).toMatchObject({ folderId: 'folder-55', files: [], emptyFolders: ['Архив'] });
    expect(nestedOuter.transaction).toBe(outer.transaction);
    expect((await db.getRepository('shipments').findOne({ filterByTk: id })).get('title')).toBe('Обновлено');
    expect(await readdir(root)).toEqual([]);
  });
});
