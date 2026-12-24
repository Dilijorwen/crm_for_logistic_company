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
import { ProcessDocumentsController } from '../ProcessDocumentsController';

it('проверяет авторизацию и идентификаторы до чтения файлового каталога', async () => {
  const actions: Record<string, (ctx: Context, next: Next) => Promise<void>> = {};
  const catalog = {
    folders: vi.fn(async () => []),
    files: vi.fn(async () => []),
    open: vi.fn(async () => ({ filename: 'Пример.pdf', content: Buffer.from('PDF') })),
  };
  const companyCatalog = {
    processFolders: vi.fn(async () => [{ id: '2026', title: '2026' }]),
    runFolders: catalog.folders,
    open: catalog.open,
    list: vi.fn(async () => ({ rows: [], total: 0 })),
  };
  const plugin = {
    app: {
      resourceManager: {
        define: (resource: { actions: typeof actions }) => Object.assign(actions, resource.actions),
        use: vi.fn(),
      },
      acl: { allow: vi.fn() },
    },
  };
  const args = [
    plugin,
    {
      permitCatalog: catalog,
      companyFileCatalog: companyCatalog,
      catalogSizes: {
        groups: async (folders: unknown[]) => folders,
        company: async () => ({ 'contracts:10': 1024 }),
      },
    },
    {},
    {},
    {},
  ] as unknown as ConstructorParameters<typeof ProcessDocumentsController>;
  new ProcessDocumentsController(...args).register();
  async function call(name: string, body: Record<string, unknown>, signedIn = true, currentRole = 'certifier') {
    const ctx = {
      state: {
        currentUser: signedIn ? { id: 4 } : null,
        currentRole,
        currentRoles: ['root', 'certifier'],
      },
      request: { body },
      set: vi.fn(),
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    };
    await actions[name](ctx as unknown as Context, vi.fn());
    return ctx as typeof ctx & { body: unknown };
  }
  const ids = { companyId: '10', contractId: '40', permitId: '50', attachmentId: '60' };
  for (const [action, field] of [
    ['companyFolderSizes', 'companyId'],
    ['catalogRunFolders', 'companyId'],
    ['openCatalogAttachment', 'contractId'],
    ['permitCatalogFolders', 'companyId'],
    ['permitCatalogFiles', 'permitId'],
    ['openPermitCatalogFile', 'attachmentId'],
  ]) {
    await expect(call(action, ids, false)).rejects.toMatchObject({ status: 401 });
    await expect(call(action, { ...ids, [field]: 'abc' })).rejects.toMatchObject({ status: 400 });
  }
  await expect(call('catalogList', { kind: 'companies', page: 1 }, false)).rejects.toMatchObject({ status: 401 });
  for (const body of [
    { kind: 'unknown', page: 1 },
    { kind: 'companies', page: 0 },
    { kind: 'shipments', page: 1 },
    { kind: 'contracts', page: 1, companyId: 10, active: 'false' },
  ])
    await expect(call('catalogList', body)).rejects.toMatchObject({ status: 400 });
  expect(companyCatalog.list).not.toHaveBeenCalled();
  expect((await call('catalogList', { kind: 'contracts', page: 2, active: false, companyId: 10 })).body).toEqual({
    rows: [],
    total: 0,
  });
  expect(companyCatalog.list).toHaveBeenCalledWith(
    { kind: 'contracts', companyId: '10', active: false },
    2,
    expect.objectContaining({ userId: '4' }),
  );
  expect(catalog.folders).not.toHaveBeenCalled();
  expect(catalog.files).not.toHaveBeenCalled();
  expect(catalog.open).not.toHaveBeenCalled();
  expect((await call('companyFolderSizes', { companyId: 10 })).body).toEqual({ sizes: { 'contracts:10': 1024 } });
  await expect(call('catalogRunFolders', { processes: true }, false)).rejects.toMatchObject({ status: 401 });
  await expect(call('catalogRunFolders', { processes: 'true' })).rejects.toMatchObject({ status: 400 });
  expect((await call('catalogRunFolders', { processes: true })).body).toEqual({
    folders: [{ id: '2026', title: '2026' }],
  });
  expect(companyCatalog.processFolders).toHaveBeenCalledWith(
    expect.objectContaining({ roles: ['certifier'], isRoot: false }),
  );
  expect((await call('catalogRunFolders', ids)).body).toEqual({ folders: [] });
  const contractFile = await call('openCatalogAttachment', ids);
  expect(contractFile.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  expect(companyCatalog.open).toHaveBeenCalledWith('10', '40', '60', expect.objectContaining({ roles: ['certifier'] }));
  expect((await call('permitCatalogFolders', ids)).body).toEqual({ folders: [] });
  expect(catalog.folders).toHaveBeenCalledWith('10', expect.objectContaining({ roles: ['certifier'], isRoot: false }));
  expect((await call('permitCatalogFiles', ids)).body).toEqual({ files: [] });
  const result = await call('openPermitCatalogFile', ids);
  expect(catalog.open).toHaveBeenCalledWith('10', '50', '60', expect.objectContaining({ roles: ['certifier'] }));
  expect(result.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  expect(result.body).toEqual(Buffer.from('PDF'));
  await call('permitCatalogFolders', ids, true, '__union__');
  expect(catalog.folders).toHaveBeenLastCalledWith(
    '10',
    expect.objectContaining({ roles: ['certifier', 'root'], isRoot: true }),
  );
});
