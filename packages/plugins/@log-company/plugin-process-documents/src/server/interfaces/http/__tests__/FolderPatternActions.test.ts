/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import { expect, it, vi } from 'vitest';
import { DocumentIntegrity } from '../../../application/DocumentIntegrity';
import { ProcessDocumentsController } from '../ProcessDocumentsController';

function fixture(query = vi.fn()) {
  type Action = (context: Context, next: Next) => Promise<void>;
  let actions: Record<string, Action> = {};
  const register = ({ actions: registered }: { actions: Record<string, Action> }) => {
    actions = registered;
  };
  const editor = { get: vi.fn(), companyRoots: vi.fn(), save: vi.fn(), journal: vi.fn() };
  const list = vi.fn().mockResolvedValue({ files: [], folders: [] });
  const createFolder = vi.fn().mockResolvedValue({ id: '7', title: 'Отчёты' });
  const plugin = {
    app: { resourceManager: { define: register, use: vi.fn() }, acl: { allow: vi.fn() } },
    db: { sequelize: { query } },
  };
  const integrity = {
    assertAdmin: DocumentIntegrity.prototype.assertAdmin,
    scan: vi.fn(),
    repair: vi.fn(),
    history: vi.fn(),
  };
  const args = [
    plugin,
    {
      integrity,
      list: { execute: list },
      createFolder: { execute: createFolder },
      folderPatterns: editor,
      saveAccessChanges: { execute: editor.save },
      accessJournal: { execute: editor.journal },
    },
    {},
    { sectionPermissions: async () => ({ sections: { ved: true }, canManageAccess: false }) },
    {},
  ] as unknown as ConstructorParameters<typeof ProcessDocumentsController>;
  new ProcessDocumentsController(...args).register();
  const call = async (action: string, body: unknown, role = 'root', method = 'POST') => {
    const context = {
      method,
      request: { body },
      state: { currentUser: role ? { id: 1 } : null, currentRole: role },
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    } as unknown as Context;
    await actions[action](context, vi.fn());
    return context.body;
  };
  return { call, editor, integrity, actions, list, createFolder, allow: plugin.app.acl.allow };
}

it('два экземпляра видят одну версию каталога и замечают отзыв доступа к отдельной ДТ и папке', async () => {
  const rule = { kind: 'role', subject: 'manager', rights: { read: true } };
  const other = { ...rule, subject: 'other', rights: { read: false } };
  const rows = [{ id: 'vedTarget:shipment:23', grants: [rule, other] }];
  const query = vi.fn().mockResolvedValue(rows);
  const first = fixture(query);
  const second = fixture(query);
  const permissions = async (instance: typeof first) =>
    (await instance.call('sectionPermissions', {}, 'manager')) as { accessRevision: string };
  const original = await permissions(first);
  expect(original.accessRevision).toEqual(expect.any(String));
  expect(JSON.stringify(original)).not.toContain('shipment:23');
  other.rights.read = true;
  expect(await permissions(second)).toEqual(original);
  rule.rights.read = false;
  const revoked = await permissions(second);
  expect(revoked.accessRevision).not.toEqual(original.accessRevision);
  expect(await permissions(first)).toEqual(revoked);
  rows.push({ id: 'folder:7', grants: [] });
  expect((await permissions(first)).accessRevision).not.toEqual(revoked.accessRevision);
});

it('проверяет идентификатор ДТ до чтения и записи папки, включая ссылки на запись', async () => {
  const { call, list, createFolder } = fixture();
  for (const shipmentId of ['01', '+1', ' 1', '9223372036854775808', {}, { value: Number.MAX_SAFE_INTEGER + 1 }]) {
    await expect(call('list', { shipmentId })).rejects.toMatchObject({ status: 400 });
    await expect(call('createFolder', { shipmentId, title: 'Отчёты' })).rejects.toMatchObject({ status: 400 });
  }
  expect(list).not.toHaveBeenCalled();
  expect(createFolder).not.toHaveBeenCalled();
  await call('list', { shipmentId: '' });
  expect(list.mock.calls.at(-1)?.[0].shipmentId).toBeNull();
  for (const shipmentId of ['1', 1, { id: 1 }, { value: '1' }, { filterByTk: { id: '1' } }]) {
    await call('list', { shipmentId });
    expect(list.mock.calls.at(-1)?.[0].shipmentId).toBe('1');
  }
});

it('сохраняет набор действий без WebDAV и требует вход для каждого из них', async () => {
  const { call, actions, allow } = fixture();
  const names = [
    'list',
    'checkIntegrity',
    'documentEvents',
    'forgetMissing',
    'restoreMissing',
    'companyFolderSizes',
    'catalogList',
    'catalogRunFolders',
    'openCatalogAttachment',
    'permitCatalogFolders',
    'permitCatalogFiles',
    'openPermitCatalogFile',
    'search',
    'archiveContents',
    'prepareArchive',
    'prepareDownload',
    'downloadStatus',
    'downloadArchive',
    'createFolder',
    'uploadFiles',
    'download',
    'preview',
    'deleteFile',
    'deleteAttachment',
    'folderDeleteSummary',
    'deleteFolder',
    'getFolderPatternAccess',
    'accessJournal',
    'setFolderPatternAccess',
    'saveAccessChanges',
    'listCompanyFolderPatterns',
    'setFolderAccess',
    'getFolderConstraints',
    'renameEntry',
    'sectionPermissions',
    'attachmentPermissions',
    'getSectionAccess',
    'setSectionAccess',
  ];
  expect(Object.keys(actions).sort()).toEqual([...names].sort());
  expect(allow).toHaveBeenCalledTimes(names.length);
  for (const name of names) {
    expect(allow).toHaveBeenCalledWith('processDocuments', name, 'loggedIn');
    await expect(call(name, {}, '')).rejects.toMatchObject({ status: 401 });
  }
});

it('проверяет пользователей и роли одинаково для уровней папок и отдельных разрешений', async () => {
  const { call, editor } = fixture();
  const folder = { kind: 'folder', folderId: '4', expectedGrants: null };
  const submit = (grants: unknown) => call('saveAccessChanges', { changes: [{ ...folder, grants }] });
  for (const subject of [
    { kind: 'user', subject: '0' },
    { kind: 'user', subject: 4 },
    { kind: 'role', subject: 'role with spaces' },
    { kind: 'unknown', subject: '1' },
  ]) {
    await expect(submit([{ ...subject, level: 'read' }])).rejects.toMatchObject({ status: 400 });
    await expect(submit({ rules: [{ ...subject, rights: { read: true } }] })).rejects.toMatchObject({ status: 400 });
  }
  expect(editor.save).not.toHaveBeenCalled();
  const grants = [{ kind: 'user', subject: '4', level: 'read' }];
  const rules = [{ kind: 'role', subject: 'manager.team', rights: { read: true } }];
  await submit(grants);
  await submit({ rules, defaultAllow: false });
  expect(editor.save).toHaveBeenNthCalledWith(1, [{ ...folder, grants }], expect.anything());
  expect(editor.save).toHaveBeenNthCalledWith(
    2,
    [{ ...folder, grants: { rules, defaultAllow: false } }],
    expect.anything(),
  );
});

it('закрывает подбор совпадений, список и общее изменение до проверки папки для рядовой роли', async () => {
  const { call, editor } = fixture();
  for (const action of [
    'accessJournal',
    'listCompanyFolderPatterns',
    'getFolderPatternAccess',
    'setFolderPatternAccess',
    'saveAccessChanges',
  ]) {
    await expect(call(action, {}, '')).rejects.toMatchObject({ status: 401 });
    await expect(call(action, {}, 'manager')).rejects.toMatchObject({ status: 403 });
  }
  expect(editor.companyRoots).not.toHaveBeenCalled();
  expect(editor.journal).not.toHaveBeenCalled();
  expect(editor.get).not.toHaveBeenCalled();
  expect(editor.save).not.toHaveBeenCalled();
});

it('открывает журнал для администратора и передаёт типовой путь без ID на проверку', async () => {
  const { call, editor } = fixture();
  await call('accessJournal', {}, 'root', 'GET');
  expect(editor.journal).toHaveBeenCalledWith(expect.objectContaining({ isRoot: true }));
  const change = { kind: 'pattern', key: '["shipment","бухгалтерия"]', rules: [], expectedRules: [] };
  await call('saveAccessChanges', { changes: [change] });
  expect(editor.save).toHaveBeenCalledWith([change], expect.objectContaining({ isRoot: true }));
  await expect(call('saveAccessChanges', { changes: [{ ...change, folderId: 'x' }] })).rejects.toMatchObject({
    status: 400,
  });
  expect(editor.save).toHaveBeenCalledOnce();
});
it('принимает только POST, корректный образец и полный снимок ожидаемых прав', async () => {
  const { call, editor } = fixture();
  const data = { folderId: '7', key: 'key', rules: [], expectedRules: [] };
  await expect(call('setFolderPatternAccess', data, 'root', 'GET')).rejects.toMatchObject({ status: 405 });
  await expect(call('setFolderPatternAccess', { ...data, folderId: 'invalid' })).rejects.toMatchObject({ status: 400 });
  await expect(call('setFolderPatternAccess', { ...data, expectedRules: undefined })).rejects.toMatchObject({
    status: 400,
  });
  await expect(call('setFolderPatternAccess', { ...data, local: { expectedGrants: null } })).rejects.toMatchObject({
    status: 400,
  });
  await call('setFolderPatternAccess', data);
  expect(editor.save).toHaveBeenCalledOnce();
});

it('проверяет все строки пакета и размер до записи', async () => {
  const { call, editor } = fixture();
  const valid = { kind: 'section', section: 'ved', rules: [], expectedRules: [] };
  const action = 'saveAccessChanges';
  for (const changes of [
    [],
    Array(2001).fill(valid),
    [valid, { kind: 'folder', folderId: '1', grants: null }],
    [{ ...valid, companyId: 'x' }],
    [{ ...valid, kind: 'other' }],
  ]) {
    await expect(call(action, { changes })).rejects.toMatchObject({ status: 400 });
  }
  expect(editor.save).not.toHaveBeenCalled();
  await call(action, { changes: [valid] });
  expect(editor.save).toHaveBeenCalledOnce();
});

it('проверяет администратора до приёма файла и требует подтверждение для удаления записи', async () => {
  const { call, integrity } = fixture();
  for (const action of ['checkIntegrity', 'documentEvents', 'restoreMissing', 'forgetMissing']) {
    await expect(call(action, {}, '')).rejects.toMatchObject({ status: 401 });
    await expect(call(action, {}, 'manager')).rejects.toMatchObject({ status: 403 });
    await expect(call(action, {}, 'root', 'GET')).rejects.toMatchObject({ status: 405 });
  }
  await expect(call('checkIntegrity', { after: '-1' })).rejects.toMatchObject({ status: 400 });
  await expect(call('checkIntegrity', { after: 1, documentId: 2 })).rejects.toMatchObject({ status: 400 });
  expect(integrity.scan).not.toHaveBeenCalled();
  const version = 'a'.repeat(64);
  await expect(call('forgetMissing', { documentId: '2', version })).rejects.toMatchObject({ status: 400 });
  expect(integrity.repair).not.toHaveBeenCalled();
  await call('forgetMissing', { documentId: '2', version, confirm: true });
  expect(integrity.repair).toHaveBeenCalledWith(expect.objectContaining({ isRoot: true }), '2', version, {
    kind: 'forget',
  });
});
