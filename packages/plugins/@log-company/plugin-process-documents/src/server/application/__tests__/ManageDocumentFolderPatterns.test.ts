/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { SaveDocumentAccessChanges } from '../SaveDocumentAccessChanges';
import { ManageDocumentFolderPatterns } from '../ManageDocumentFolderPatterns';
import { DocumentScopeService } from '../DocumentScopeService';
import type { DocumentActor, ProcessDocumentsRepository } from '../ports/ProcessDocumentsRepository';
import type { DocumentAccessRule } from '../../../contracts/processDocuments';

const root: DocumentActor = { isRoot: true, userId: '1', authorizationContext: {} };
const rules: DocumentAccessRule[] = [{ kind: 'role', subject: 'clerk', rights: { read: false } }];

function fixture() {
  const folder = {
    id: '90',
    title: 'Архив',
    companyArea: 'company',
    companyId: '7',
    shipmentId: null,
    draftToken: null,
    parentFolderId: null,
  };
  const transaction = {};
  const repository = {
    findFolderById: vi.fn(async (id: string) => (id === folder.id ? folder : null)),
    setFolderGrants: vi.fn(),
    withTransaction: vi.fn((work) => work(transaction)),
    lockDocumentScope: vi.fn(),
  };
  const db = repository as unknown as ProcessDocumentsRepository;
  const policy = { readPatterns: vi.fn(async () => new Map()), savePattern: vi.fn(), saveSection: vi.fn() };
  const catalog = {
    companyRoots: vi.fn(),
    preview: vi.fn(async () => ({ matchCount: 2, matches: ['Нептун / Архив', 'Альфа / Архив'] })),
  };
  const scopes = new DocumentScopeService(db, { assertAccess: vi.fn(), assertCompanyAccess: vi.fn() }, policy);
  return {
    folder,
    policy,
    transaction,
    catalog,
    repository,
    editor: new ManageDocumentFolderPatterns(scopes, policy, catalog),
    save: new SaveDocumentAccessChanges(db, scopes, policy, vi.fn()),
  };
}

describe('Общие правила для папок', () => {
  it('в одной транзакции задаёт права раздела и ещё не созданных стандартных папок без вымышленного ID', async () => {
    const { save, policy, repository, transaction } = fixture();
    const expectedRules: DocumentAccessRule[] = [];
    const pattern = { kind: 'pattern' as const, rules, expectedRules };
    const business = '["company","по запросу","учредительные документы"]';
    const department = '["shipment","бухгалтерия"]';
    await save.execute(
      [
        { kind: 'section', section: 'ved', rules, expectedRules },
        { ...pattern, key: business },
        { ...pattern, key: department },
      ],
      root,
    );
    expect(repository.withTransaction).toHaveBeenCalledOnce();
    expect(repository.findFolderById).not.toHaveBeenCalled();
    expect(policy.saveSection).toHaveBeenCalledWith('ved', null, rules, [], transaction);
    expect(policy.savePattern).toHaveBeenCalledWith(business, rules, [], transaction);
    expect(policy.savePattern).toHaveBeenCalledWith(department, rules, [], transaction);
    await expect(save.execute([{ ...pattern, key: '["run","несуществующая папка"]' }], root)).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SCOPE',
    });
    expect(policy.savePattern).toHaveBeenCalledTimes(2);
  });
  it('определяет правило по существующей папке и сохраняет локальное и общее изменение в одной транзакции', async () => {
    const { editor, save, catalog, policy, repository, transaction } = fixture();
    const response = await editor.get('90', root);
    expect(response).toMatchObject({ path: ['Архив'], matchCount: 2, ownerLabel: 'во всех компаниях', rules: [] });
    expect(catalog.preview).toHaveBeenCalledWith({ mode: 'company', companyArea: 'company', companyId: '7' }, [
      'Архив',
    ]);
    await save.execute(
      [
        { kind: 'folder', folderId: '90', expectedGrants: null, grants: { rules } },
        { kind: 'pattern', folderId: '90', key: response.key, rules, expectedRules: [] },
      ],
      root,
    );
    expect(policy.savePattern).toHaveBeenCalledWith(response.key, rules, [], transaction);
    expect(repository.setFolderGrants).toHaveBeenCalledWith('90', { rules }, root.userId, null, transaction);
  });
  it('отклоняет повторные изменения одной цели до первой записи', async () => {
    const { save, policy, repository } = fixture();
    const change = { kind: 'section', section: 'ved', rules, expectedRules: [] } as const;
    await expect(
      save.execute(
        [
          { ...change, expectedRules: [] },
          { ...change, expectedRules: [] },
        ],
        root,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_FOLDER_ACCESS' });
    expect(repository.withTransaction).not.toHaveBeenCalled();
    expect(policy.saveSection).not.toHaveBeenCalled();
  });
  it('не применяет общее правило к изменившемуся пути и не раскрывает чужим ролям совпадения', async () => {
    const { editor, save, folder, repository, policy, catalog } = fixture();
    const actor = { ...root, isRoot: false };
    await expect(editor.get('90', actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(editor.companyRoots(actor)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    await expect(
      save.execute([{ kind: 'pattern', folderId: '90', key: 'key', rules, expectedRules: [] }], actor),
    ).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(repository.findFolderById).not.toHaveBeenCalled();
    expect(catalog.companyRoots).not.toHaveBeenCalled();
    const { key } = await editor.get('90', root);
    folder.title = 'Другая папка';
    await expect(
      save.execute([{ kind: 'pattern', folderId: '90', key, rules, expectedRules: [] }], root),
    ).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
    expect(policy.savePattern).not.toHaveBeenCalled();
    await expect(editor.get('404', root)).rejects.toMatchObject({ code: 'FOLDER_NOT_FOUND' });
  });
});
