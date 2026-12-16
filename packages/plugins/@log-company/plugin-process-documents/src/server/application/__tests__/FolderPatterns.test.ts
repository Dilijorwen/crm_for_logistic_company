/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { DocumentAccessRule } from '../../../contracts/processDocuments';
import { folderPatternKey } from '../../domain/documents/FolderPattern';
import { recordMatchesScope, type DocumentScope } from '../../domain/documents/DocumentScope';
import { DocumentFolderService } from '../DocumentFolderService';
import { DocumentScopeService } from '../DocumentScopeService';
import { ListProcessDocuments } from '../ListProcessDocuments';
import type { DocumentFolderRecord, ProcessDocumentsRepository } from '../ports/ProcessDocumentsRepository';

const company = { mode: 'company', companyArea: 'company', companyId: '1' } as const;
const actor = { userId: '7', roles: ['manager'], authorizationContext: {}, isRoot: false };
const deny: DocumentAccessRule = { kind: 'role', subject: 'manager', rights: { read: false } };

function folder(id: string, title: string, overrides: Partial<DocumentFolderRecord> = {}): DocumentFolderRecord {
  return {
    id,
    title,
    companyId: '1',
    companyArea: 'company',
    shipmentId: null,
    draftToken: null,
    parentFolderId: null,
    createdById: null,
    ...overrides,
  };
}

function fixture(rows: DocumentFolderRecord[]) {
  const rules = new Map<string, DocumentAccessRule[]>();
  const children = async (scope: DocumentScope, parent: string | null) =>
    rows.filter((row) => row.parentFolderId === parent && recordMatchesScope(row, scope));
  const repository = {
    findFolderById: async (id: string) => rows.find((row) => row.id === id) ?? null,
    listChildFolders: children,
    listFolders: children,
    listFolderTitles: async (scope: DocumentScope, parent: string | null) =>
      (await children(scope, parent)).map((row) => row.title),
    listDocuments: async () => [],
    createFolder: vi.fn(),
  };
  const readPatterns = vi.fn(async (keys: string[]) => new Map([...rules].filter(([key]) => keys.includes(key))));
  const port = repository as unknown as ProcessDocumentsRepository;
  const service = new DocumentScopeService(
    port,
    { assertAccess: vi.fn(), assertCompanyAccess: vi.fn() },
    { readPatterns },
  );
  const list = (companyId: string, folderId: string | null) =>
    new ListProcessDocuments(port, service).execute({
      companyId,
      companyArea: 'company',
      folderId,
      actor,
      shipmentId: null,
      draftToken: null,
    });
  const folders = new DocumentFolderService(port, service, { generate: () => 'new' });
  return { rules, service, repository, list, folders };
}

describe('Общие правила для папок по имени и месту', () => {
  it('применяет одно правило к существующей и будущей папке в другой компании, включая вложенные файлы', async () => {
    const rows = [folder('1', 'Архив'), folder('2', 'Другое'), folder('3', 'Архив', { parentFolderId: '2' })];
    const { rules, service, list } = fixture(rows);
    rules.set(folderPatternKey(company, ['Архив']), [deny]);
    expect((await list('1', null)).folders.map((f) => f.id)).toEqual(['2']);
    expect((await list('1', '2')).folders.map((f) => f.id)).toEqual(['3']);
    rows.push(
      folder('4', 'АРХИВ', { companyId: '2' }),
      folder('5', '2026', {
        companyId: '2',
        parentFolderId: '4',
        grants: { rules: [{ kind: 'user', subject: actor.userId, rights: { read: true } }] },
      }),
    );
    expect((await list('2', null)).folders).toEqual([]);
    for (const right of ['read', 'write', 'rename', 'delete'] as const) {
      await expect(service.assertFolderAccess('5', { ...company, companyId: '2' }, right, actor)).rejects.toMatchObject(
        { code: 'DOCUMENT_ACCESS_DENIED' },
      );
    }
  });

  it('различает владельцев и полный относительный путь, сохраняет правила при смене номера машины/поставки/контракта', () => {
    const path = ['Архив', 'Договоры'];
    const keys = [
      company,
      { ...company, companyArea: undefined },
      { ...company, companyArea: 'permits' },
      { ...company, companyArea: 'contract:12' },
      { mode: 'shipment', shipmentId: '1' },
      { mode: 'run', runId: '1' },
      { mode: 'cargo', cargoOrderId: '1' },
    ] satisfies DocumentScope[];
    expect(new Set(keys.map((scope) => folderPatternKey(scope, path))).size).toBe(keys.length);
    expect(folderPatternKey(company, path)).not.toBe(folderPatternKey(company, ['Договоры']));
    expect(folderPatternKey({ ...company, companyArea: 'contract:19' }, path)).toBe(
      folderPatternKey({ ...company, companyArea: 'contract:22' }, path),
    );
    expect(folderPatternKey({ mode: 'draft', draftToken: 'draft' }, path)).toBe(
      folderPatternKey({ mode: 'shipment', shipmentId: '3' }, path),
    );
    expect(folderPatternKey({ mode: 'run', runId: '1' }, path)).toBe(
      folderPatternKey({ mode: 'run', runId: '2' }, path),
    );
  });

  it('показывает источник ограничения и применяет персональное правило в списке, при прямом доступе и загрузке новой папки', async () => {
    const path = ['Бухгалтерия'];
    const { rules, service, list, folders, repository } = fixture([folder('1', path[0])]);
    const key = folderPatternKey(company, path);
    const grants: DocumentAccessRule[] = [
      { kind: 'user', subject: actor.userId, rights: { write: false, rename: false, delete: false } },
    ];
    rules.set(key, grants);
    expect((await list('1', null)).folders).toMatchObject([
      { id: '1', canWrite: false, canRename: false, canDelete: false },
    ]);
    expect(await service.folderPatternConstraints(company, [...path, '2026'])).toMatchObject([
      { patternKey: key, grants: { rules: grants } },
    ]);
    await expect(service.assertFolderAccess('1', company, 'write', actor)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(
      folders.createPath({ ...company, companyId: '2' }, null, [...path, '2026'], actor, new Map(), {}),
    ).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(repository.createFolder).not.toHaveBeenCalled();
  });

  it('защищает правило для другой роли при переименовании родителя, допускает смену регистра и действие администратора', async () => {
    const parent = folder('1', 'Архив');
    const { rules, service } = fixture([parent, folder('2', 'Счета', { parentFolderId: '1' })]);
    rules.set(folderPatternKey(company, ['Архив', 'Счета']), [{ ...deny, subject: 'clerk' }]);
    await expect(service.assertFolderPatternRename(parent, company, 'Копии', actor, {})).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    await expect(service.assertFolderPatternRename(parent, company, 'АРХИВ', actor, {})).resolves.toBeUndefined();
    await expect(
      service.assertFolderPatternRename(parent, company, 'Копии', { ...actor, isRoot: true }, {}),
    ).resolves.toBeUndefined();
  });

  it('защищает системные папки по полному пути, оставляет доступными операции над их содержимым', async () => {
    const requests = folder('1', 'По запросу');
    const corporate = folder('2', 'Учредительные документы', { parentFolderId: '1' });
    const own = folder('3', 'Учредительные документы', { parentFolderId: '2' });
    const { service, list } = fixture([requests, corporate, own]);
    for (const right of ['delete', 'rename'] as const) {
      for (const target of [requests, corporate]) {
        await expect(service.resolveForFolder(target, null, right, { ...actor, isRoot: true })).rejects.toMatchObject({
          code: 'DOCUMENT_ACCESS_DENIED',
        });
      }
      await expect(service.resolveForFolder(own, null, right, actor)).resolves.toEqual(company);
    }
    expect((await list('1', '1')).folders).toMatchObject([{ id: '2', canRename: false, canDelete: false }]);
    expect((await list('1', '2')).folders).toMatchObject([{ id: '3', canRename: true, canDelete: true }]);
    expect((await list('1', '2')).permissions).toMatchObject({ canRename: true, canDelete: true });
  });
});
