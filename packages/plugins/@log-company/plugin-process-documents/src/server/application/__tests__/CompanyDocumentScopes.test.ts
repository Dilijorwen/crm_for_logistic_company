/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { DownloadProcessDocument } from '../DownloadProcessDocument';
import { PreviewDocument } from '../PreviewDocument';
import { DocumentScopeService } from '../DocumentScopeService';
import { ListProcessDocuments } from '../ListProcessDocuments';
import { documentStorageOwnerPath } from '../documentStorageOwnerPath';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type {
  DocumentActor,
  DocumentFolderRecord,
  ProcessDocumentsRepository,
} from '../ports/ProcessDocumentsRepository';

const actor: DocumentActor = { isRoot: false, userId: '7', roles: ['manager'], authorizationContext: {} };
const run = { mode: 'run' as const, runId: '87' };
const request = { shipmentId: null, draftToken: null, actor, companyId: '10', runId: '87' };

function folder(id: string, overrides: Partial<DocumentFolderRecord> = {}): DocumentFolderRecord {
  return {
    id,
    title: `Папка ${id}`,
    companyId: null,
    runId: '87',
    shipmentId: null,
    draftToken: null,
    parentFolderId: null,
    createdById: '1',
    ...overrides,
  };
}

function fixture(rows: DocumentFolderRecord[] = []) {
  const assertCompanyAccess = vi.fn(async () => undefined);
  const allowsCompanyFolderSection = vi.fn(async (_section: string, _company: string, _right: string) => true);
  const assertRunAccess = vi.fn(async () => undefined);
  const assertAccess = vi.fn(async () => undefined);
  const listDocuments = vi.fn(async () => []);
  const repository = {
    lockDocumentScope: vi.fn(),
    findDocumentById: vi.fn(async (id: string) => ({
      id,
      runId: '87',
      folderId: '31',
      title: 'Текст.txt',
      storageKey: 'example',
    })),
    findFolderById: vi.fn(async (id: string) => rows.find((row) => row.id === id) ?? null),
    shipmentExists: vi.fn(async () => true),
    listFolders: vi.fn(async (_scope, parent: string | null) => rows.filter((row) => row.parentFolderId === parent)),
    listDocuments,
  } as unknown as ProcessDocumentsRepository;
  const scopes = new DocumentScopeService(repository, {
    assertAccess,
    assertCompanyAccess,
    assertRunAccess,
    allowsCompanyFolderSection,
  });
  return {
    scopes,
    allowsCompanyFolderSection,
    assertCompanyAccess,
    assertRunAccess,
    listDocuments,
    list: new ListProcessDocuments(repository, scopes),
  };
}

describe('Company and run document scopes', () => {
  it('проверяет раздел, владельца и права записи при загрузке в подпапку формы компании и при сохранении', async () => {
    const owner = { runId: null, companyId: '10', companyArea: 'company' as const };
    const child = folder('33', { ...owner, title: 'Архив', parentFolderId: '31' });
    const { scopes, allowsCompanyFolderSection } = fixture([
      folder('30', { ...owner, title: 'По запросу' }),
      folder('31', { ...owner, title: 'Учредительные документы', parentFolderId: '30' }),
      folder('32', { ...owner, title: 'Контракт', parentFolderId: '30' }),
      child,
      folder('34', { ...owner, companyId: '11', parentFolderId: '31' }),
    ]);
    await scopes.assertCompanyFormAccess('10', child.id, actor);
    child.title = 'Сканы';
    await scopes.assertCompanyFormAccess('10', child.id, actor, {});
    await expect(scopes.assertCompanyFormAccess('10', '32', { ...actor, isRoot: true })).rejects.toMatchObject({
      code: 'CROSS_SCOPE_FOLDER',
    });
    await expect(scopes.assertCompanyFormAccess('10', '34', actor)).rejects.toMatchObject({
      code: 'CROSS_SCOPE_FOLDER',
    });
    allowsCompanyFolderSection.mockImplementation(
      async (section, _company, operation) => section !== 'corporate' || operation !== 'write',
    );
    await expect(scopes.assertCompanyFormAccess('10', child.id, actor, {})).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });

  it('защищает только стандартные папки в корне поставки, не их содержимое', async () => {
    const owner = { shipmentId: '1042', runId: null };
    const department = folder('30', { ...owner, title: 'Карго' });
    const nested = folder('31', { ...owner, title: 'Карго', parentFolderId: department.id });
    const custom = folder('32', { ...owner, title: 'Архив' });
    const { scopes, list } = fixture([department, nested, custom]);
    const root = { ...actor, isRoot: true };
    const input = { ...request, ...owner, companyId: null, actor: root };

    await expect(list.execute({ ...input, folderId: null })).resolves.toMatchObject({
      folders: [
        { id: '30', canDelete: false, canRename: false, canWrite: true },
        { id: '32', canDelete: true, canRename: true },
      ],
    });
    await expect(list.execute({ ...input, folderId: department.id })).resolves.toMatchObject({
      currentFolder: { id: '30', canRename: false },
      permissions: { canDelete: true, canRename: true },
      folders: [{ id: '31', canDelete: true, canRename: true }],
    });
    for (const operation of ['delete', 'rename'] as const) {
      await expect(scopes.resolveForFolder(department, null, operation, root)).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_DENIED',
      });
      await expect(scopes.resolveForFolder(nested, null, operation, root)).resolves.toMatchObject({ mode: 'shipment' });
    }
  });

  it('ограничивает папку «По запросу» отдельно от остальных папок компании', async () => {
    const owner = { runId: null, companyId: '10', companyArea: 'company' as const };
    const input = { ...request, ...owner, folderId: null };
    const empty = fixture();
    empty.allowsCompanyFolderSection.mockImplementation(
      async (section, _company, operation) => section !== 'requests' || operation === 'read',
    );
    await expect(empty.list.execute(input)).resolves.toMatchObject({
      emptyRequestFolders: ['По запросу'],
      virtualFolderWrite: { 'По запросу': false },
    });
    const current = fixture([folder('30', { ...owner, title: 'По запросу' }), folder('40', owner)]);
    current.allowsCompanyFolderSection.mockImplementation(async (section) => section !== 'requests');
    await expect(current.list.execute(input)).resolves.toMatchObject({ folders: [{ id: '40' }] });
    await expect(current.list.execute({ ...input, folderId: '30' })).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });
  it('отделяет загруженные разрешительные документы от остальных папок компании', async () => {
    const { scopes, assertCompanyAccess } = fixture([
      folder('30', { companyId: '10', runId: null, companyArea: 'company' }),
      folder('31', { companyId: '10', runId: null, companyArea: 'permits' }),
    ]);
    const scope = await scopes.resolve({
      ...request,
      runId: null,
      operation: 'write',
      companyArea: 'permits',
    });
    expect(assertCompanyAccess).toHaveBeenCalledWith(scope, 'write', actor);
    expect(documentStorageOwnerPath(scope)).toBe('companies/10/permits');
    await expect(scopes.requireFolder('31', scope)).resolves.toMatchObject({ id: '31' });
    await expect(scopes.requireFolder('30', scope)).rejects.toMatchObject({ code: 'CROSS_SCOPE_FOLDER' });
  });
  it('предлагает пустую папку «По запросу» для компании до первой загрузки', async () => {
    const { list } = fixture();
    const company = { ...request, runId: null, folderId: null, companyArea: 'company' as const };
    await expect(list.execute(company)).resolves.toMatchObject({ emptyRequestFolders: ['По запросу'] });
    await expect(list.execute({ ...company, companyArea: undefined })).resolves.not.toHaveProperty(
      'emptyRequestFolders',
    );
  });

  it('не заменяет скрытую папку доступной пустой веткой', async () => {
    const company = { ...request, runId: null, companyArea: 'company' as const };
    const owner = { runId: null, companyId: '10', companyArea: 'company' as const };
    const hidden = [{ kind: 'role' as const, subject: 'declarant', level: 'read' as const }];
    const root = folder('30', { ...owner, title: 'По запросу', grants: hidden });
    const hiddenRoot = fixture([root]);
    await expect(hiddenRoot.list.execute({ ...company, folderId: null })).resolves.toEqual(
      expect.objectContaining({ folders: [] }),
    );
    await expect(hiddenRoot.list.execute({ ...company, folderId: null })).resolves.not.toHaveProperty(
      'emptyRequestFolders',
    );

    const contract = folder('31', { ...owner, title: 'Контракт', parentFolderId: '30', grants: hidden });
    const visibleRoot = fixture([{ ...root, grants: null }, contract]);
    await expect(visibleRoot.list.execute({ ...company, folderId: '30' })).resolves.toMatchObject({
      folders: [],
      emptyRequestFolders: ['Учредительные документы'],
    });
  });
  it('uses the same run owner from the card and both linked companies', async () => {
    const { scopes, list, listDocuments, assertRunAccess } = fixture([folder('30')]);
    await list.execute({ ...request, folderId: null });
    await list.execute({ ...request, companyId: '11', folderId: null });
    await list.execute({ ...request, companyId: null, folderId: null });
    expect(listDocuments.mock.calls).toEqual([
      [run, null],
      [run, null],
      [run, null],
    ]);
    expect(assertRunAccess).toHaveBeenCalledWith('87', 'read', actor, '10');
    expect(assertRunAccess).toHaveBeenCalledWith('87', 'read', actor, '11');
    expect(assertRunAccess).toHaveBeenCalledWith('87', 'read', actor, null);
    await expect(scopes.resolveForFolder(folder('30'), null, 'write', actor)).resolves.toEqual(run);
    expect(documentStorageOwnerPath(run)).toBe('runs/87');
  });

  it('rejects an ambiguous owner', async () => {
    const { scopes, assertRunAccess } = fixture();
    await expect(scopes.resolve({ ...request, shipmentId: '1042', operation: 'read' })).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SCOPE',
    });
    expect(assertRunAccess).not.toHaveBeenCalled();
  });

  it('rejects folders belonging to a different run, a shipment or a company', async () => {
    const { list, listDocuments } = fixture([
      folder('30', { runId: '88' }),
      folder('31', { runId: null, shipmentId: '1042' }),
      folder('32', { runId: null, companyId: '10' }),
    ]);
    for (const folderId of ['30', '31', '32']) {
      await expect(list.execute({ ...request, folderId })).rejects.toMatchObject({ code: 'CROSS_SCOPE_FOLDER' });
    }
    expect(listDocuments).not.toHaveBeenCalled();
  });

  it('hides restricted folders and checks their grants when a child is requested directly', async () => {
    const restricted = folder('30', { grants: [{ kind: 'role', subject: 'declarant', level: 'read' }] });
    const child = folder('31', { parentFolderId: '30', grants: [{ kind: 'user', subject: '7', level: 'delete' }] });
    const { list } = fixture([restricted, child, folder('32')]);
    const root = await list.execute({ ...request, folderId: null });
    expect(root.folders.map((item) => item.id)).toEqual(['32']);
    await expect(list.execute({ ...request, folderId: '31' })).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });

  it('allows an individual reader and omits mutation permissions inside a read-only folder', async () => {
    const { list } = fixture([folder('30', { grants: [{ kind: 'user', subject: '7', level: 'read' }] })]);
    const result = await list.execute({ ...request, folderId: '30' });
    expect(result.permissions).toEqual({
      canRead: true,
      canDownload: true,
      canWrite: false,
      canDelete: false,
      canRename: false,
      canManageAccess: false,
    });
  });

  it('разделяет загрузку и скачивание по всем уровням папки', async () => {
    const parent = folder('30', {
      grants: { rules: [{ kind: 'role', subject: 'manager', rights: { download: false } }] },
    });
    const child = folder('31', {
      parentFolderId: '30',
      grants: { rules: [{ kind: 'user', subject: '7', rights: { download: true } }] },
    });
    const { list, scopes } = fixture([parent, child]);
    const result = await list.execute({ ...request, folderId: '31' });
    expect(result.permissions).toMatchObject({ canRead: true, canDownload: false, canWrite: true });
    const open = vi.fn().mockResolvedValue(Buffer.from('document'));
    const original = new DownloadProcessDocument(scopes, {
      open,
      store: vi.fn(),
      delete: vi.fn(),
      enqueueDeletion: vi.fn(),
      enqueuePrefixDeletion: vi.fn(),
    });
    const source = { documentId: '12', draftToken: null };
    await expect(original.execute({ ...source, actor })).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(open).not.toHaveBeenCalled();
    const preview = new PreviewDocument(original, { open: vi.fn() }, { open: vi.fn() }, vi.fn(), async () => ({
      kind: 'text',
      text: 'копия',
      limited: false,
    }));
    await expect(preview.execute(source, actor)).resolves.toMatchObject({ kind: 'text', text: 'копия' });
    expect(open).toHaveBeenCalledOnce();
  });
  it('keeps source permissions even when a folder grants access', async () => {
    const { list, assertRunAccess } = fixture([folder('30')]);
    assertRunAccess.mockRejectedValue(new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Недоступно'));
    await expect(list.execute({ ...request, folderId: '30' })).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });
});
