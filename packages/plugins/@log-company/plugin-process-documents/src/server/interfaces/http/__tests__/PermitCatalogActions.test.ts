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
  const plugin = {
    app: {
      resourceManager: {
        define: (resource: { actions: typeof actions }) => Object.assign(actions, resource.actions),
        use: vi.fn(),
      },
      acl: { allow: vi.fn() },
    },
  };
  const args = [plugin, { permitCatalog: catalog }, {}, {}, {}] as unknown as ConstructorParameters<
    typeof ProcessDocumentsController
  >;
  new ProcessDocumentsController(...args).register();
  async function call(name: string, body: Record<string, unknown>, signedIn = true) {
    const ctx = {
      state: { currentUser: signedIn ? { id: 4 } : null, currentRole: 'certifier' },
      request: { body },
      set: vi.fn(),
      throw(status: number, message: string) {
        throw Object.assign(new Error(message), { status });
      },
    };
    await actions[name](ctx as unknown as Context, vi.fn());
    return ctx as typeof ctx & { body: unknown };
  }
  const ids = { companyId: '10', permitId: '50', attachmentId: '60' };
  for (const [action, field] of [
    ['permitCatalogFolders', 'companyId'],
    ['permitCatalogFiles', 'permitId'],
    ['openPermitCatalogFile', 'attachmentId'],
  ]) {
    await expect(call(action, ids, false)).rejects.toMatchObject({ status: 401 });
    await expect(call(action, { ...ids, [field]: 'abc' })).rejects.toMatchObject({ status: 400 });
  }
  expect(catalog.folders).not.toHaveBeenCalled();
  expect(catalog.files).not.toHaveBeenCalled();
  expect(catalog.open).not.toHaveBeenCalled();
  expect((await call('permitCatalogFolders', ids)).body).toEqual({ folders: [] });
  expect((await call('permitCatalogFiles', ids)).body).toEqual({ files: [] });
  const result = await call('openPermitCatalogFile', ids);
  expect(catalog.open).toHaveBeenCalledWith('10', '50', '60', expect.objectContaining({ roles: ['certifier'] }));
  expect(result.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  expect(result.body).toEqual(Buffer.from('PDF'));
});
