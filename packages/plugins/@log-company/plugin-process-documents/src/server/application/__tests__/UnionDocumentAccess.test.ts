/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { DocumentAccessRule, DocumentRight, DocumentSection } from '../../../contracts/processDocuments';
import { folderPatternKey } from '../../domain/documents/FolderPattern';
import { DocumentSectionAccess } from '../DocumentSectionAccess';
import { DocumentScopeService } from '../DocumentScopeService';
import { DownloadProcessDocument } from '../DownloadProcessDocument';
import { sharedDocumentKey } from '../ports/DocumentShare';
import { ListProcessDocuments } from '../ListProcessDocuments';
import type { DocumentStorage } from '../ports/DocumentStorage';
import type { DocumentFolderRecord, ProcessDocumentsRepository } from '../ports/ProcessDocumentsRepository';

const actor = { userId: '4', roles: ['manager', 'observer'], isRoot: false, authorizationContext: {} };
const company = { mode: 'company', companyId: '10', companyArea: 'company' } as const;
const target = { companyId: '10', companyArea: 'company', shipmentId: null, draftToken: null } as const;
const grant = (subject: string): DocumentAccessRule => ({
  kind: 'role',
  subject,
  rights: { read: true, write: true, download: true, rename: true, delete: true },
});
const deny = (subject: string, right: DocumentRight): DocumentAccessRule => ({
  kind: 'role',
  subject,
  rights: { [right]: false },
});

function fixture() {
  const sections = new Map<DocumentSection, DocumentAccessRule[]>([['company', [grant('manager')]]]);
  const patterns = new Map<string, DocumentAccessRule[]>();
  const parent: DocumentFolderRecord = { ...target, id: '1', title: 'Отдел', parentFolderId: null, createdById: '1' };
  const child: DocumentFolderRecord = { ...parent, id: '2', title: 'Отчёты', parentFolderId: parent.id };
  const file = {
    ...target,
    id: '3',
    title: 'Пример.pdf',
    folderId: child.id,
    storageKey: 'example',
    fileSize: 2,
    createdById: '1' as string | null,
    author: 'Менеджер',
  };
  const folders = [parent, child];
  const repository = {
    findFolderById: async (id: string) => folders.find((item) => item.id === id) ?? null,
    findDocumentById: async () => file,
    listFolders: async (_scope: unknown, id: string | null) => folders.filter((item) => item.parentFolderId === id),
    listDocuments: async (_scope: unknown, id: string | null) => (id === child.id ? [file] : []),
  } as unknown as ProcessDocumentsRepository;
  const rules = new DocumentSectionAccess({
    read: async (section, id) => (id ? [] : sections.get(section) ?? []),
    save: vi.fn(),
  });
  const service = new DocumentScopeService(
    repository,
    {
      assertAccess: vi.fn(),
      assertCompanyAccess: (scope, right, current) => rules.assert('company', scope.companyId, right, current),
      allowsCompanyFolderSection: (section, id, right, current) => rules.allows(section, id, right, current),
    },
    { readPatterns: async (keys) => new Map([...patterns].filter(([key]) => keys.includes(key))) },
  );
  const list = (folderId: string | null) =>
    new ListProcessDocuments(repository, service).execute({ ...target, folderId, actor });
  const open = vi.fn(async () => Buffer.from('ok'));
  const download = () =>
    new DownloadProcessDocument(service, { open } as unknown as DocumentStorage).execute({
      documentId: file.id,
      draftToken: null,
      actor,
    });
  return { sections, patterns, parent, child, file, service, rules, list, download, open };
}

describe('Файловый доступ при объединении ролей', () => {
  it('отличает автоматически найденный сетевой файл от загруженного сотрудником', async () => {
    const { file, child, list } = fixture();
    file.storageKey = sharedDocumentKey(file.id);
    expect((await list(child.id)).files[0].author).toBe('Менеджер');
    file.createdById = null;
    file.author = '';
    expect((await list(child.id)).files[0].author).toBe('Система');
    file.storageKey = 'example';
    expect((await list(child.id)).files[0].author).toBe('');
  });

  it('показывает систему для стандартных папок и сохраняет автора пользовательских папок', async () => {
    const { parent, child, sections, list } = fixture();
    parent.title = 'По запросу';
    parent.author = 'Менеджер';
    parent.createdAt = '2026-01-01T10:00:00Z';
    parent.updatedAt = parent.createdAt;
    parent.updatedByName = 'Менеджер';
    child.author = 'Юрист';
    sections.set('requests', [grant('manager')]);
    sections.set('corporate', [grant('manager')]);
    expect((await list(null)).folders[0]).toMatchObject({
      author: 'Система',
      createdById: '1',
      updatedByName: 'Система',
    });
    parent.updatedAt = '2026-02-01T10:00:00Z';
    parent.updatedByName = 'Администратор';
    expect((await list(parent.id)).currentFolder).toMatchObject({ author: 'Система', updatedByName: 'Администратор' });
    expect((await list(parent.id)).folders[0].author).toBe('Юрист');
    child.title = 'Учредительные документы';
    expect((await list(parent.id)).folders[0].author).toBe('Система');
  });

  it('не позволяет роли без доступа к компании снять запрет вложенной папки', async () => {
    const { parent, child, list, download, open, sections } = fixture();
    child.grants = { rules: [{ kind: 'role', subject: 'manager', rights: { download: false, write: false } }] };
    expect((await list(parent.id)).folders[0]).toMatchObject({ id: child.id, canWrite: false });
    expect((await list(child.id)).permissions).toMatchObject({ canRead: true, canDownload: false, canWrite: false });
    await expect(download()).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(open).not.toHaveBeenCalled();
    sections.set('company', [grant('manager'), grant('observer')]);
    expect((await list(child.id)).permissions.canDownload).toBe(true);
    await download();
    expect(open).toHaveBeenCalledOnce();
  });

  it('скрывает папку при несовместимых ограничениях предка и типового пути', async () => {
    const { sections, parent, child, list, patterns, download } = fixture();
    sections.set('company', [grant('manager'), grant('observer')]);
    parent.grants = { rules: [deny('observer', 'read')] };
    patterns.set(folderPatternKey(company, [parent.title, child.title]), [deny('manager', 'read')]);
    expect((await list(parent.id)).folders).toEqual([]);
    await expect(list(child.id)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(download()).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
  });

  it.each(['write', 'rename', 'delete'] as const)('проверяет весь путь при операции %s', async (right) => {
    const { child, service, file } = fixture();
    child.grants = { rules: [deny('manager', right)] };
    await expect(
      service.resolveForDocument(
        { ...file, createdById: '4', originalFilename: file.title, mimeType: 'application/pdf' },
        null,
        right,
        actor,
      ),
    ).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(service.resolveForFolder(child, null, right, actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });

  it('проверяет единый путь для виртуальных папок, учитывает личный доступ сотрудника', async () => {
    const { sections, rules, list } = fixture();
    sections.set('requests', [grant('manager')]);
    sections.set('corporate', [grant('observer')]);
    expect(await rules.allows('corporate', '10', 'read', actor)).toBe(false);
    expect((await list(null)).virtualFolderWrite).toEqual({ 'По запросу': true });
    sections.set('corporate', [{ ...grant(actor.userId), kind: 'user' }]);
    expect((await list(null)).virtualFolderWrite).toEqual({ 'По запросу': true, 'Учредительные документы': true });
  });

  it('проверяет права новой подпапки той же ролью, что и у родителя', async () => {
    const { parent, patterns, service } = fixture();
    patterns.set(folderPatternKey(company, [parent.title, 'Документы']), [deny('manager', 'write')]);
    await expect(service.assertNewFolderAccess(company, parent.id, 'Документы', actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
  });
});
