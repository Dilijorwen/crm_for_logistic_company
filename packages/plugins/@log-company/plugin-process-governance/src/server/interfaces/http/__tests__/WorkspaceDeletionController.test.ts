/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context, Next } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceDeletionController } from '../WorkspaceDeletionController';

type Handler = (context: Context, next: Next) => Promise<void>;

async function remove(action: string, failure: Error) {
  const handlers: Record<string, Handler> = {};
  const plugin = {
    db: { sequelize: { transaction: vi.fn().mockRejectedValue(failure) } },
    app: {
      acl: { allow: vi.fn() },
      logger: { error: vi.fn() },
      resourceManager: {
        define({ actions }: { actions: Record<string, Handler> }) {
          Object.assign(handlers, actions);
        },
      },
    },
  } as unknown as Plugin;
  new WorkspaceDeletionController(plugin).register();
  const values = action === 'destroySelection' ? { runIds: ['1'], shipmentIds: ['2'] } : { rowIds: ['1:2'] };
  const context = {
    method: 'POST',
    state: { currentUser: { id: '3' } },
    can: () => ({}),
    action: { params: { values } },
    throw(status: number, message: string, details?: { code: string }) {
      throw Object.assign(new Error(message), { status, ...details });
    },
  } as unknown as Context;
  await handlers[action](context, vi.fn());
}

describe.each(['destroySelection', 'destroyShipments'])('%s', (action) => {
  const conflict = { name: 'ProcessDocumentsError', status: 409, code: 'OWNER_HAS_SHARED_DOCUMENTS' };

  it('возвращает только публичное описание конфликта сетевых документов', async () => {
    const failure = Object.assign(new Error('Внутренний путь'), conflict);
    await expect(remove(action, failure)).rejects.toMatchObject({
      status: 409,
      code: 'OWNER_HAS_SHARED_DOCUMENTS',
      message: expect.stringContaining('сетевой папке'),
    });
  });

  it.each([{ name: 'Error' }, { status: 500 }, { code: 'OTHER' }])(
    'не передаёт внутренний текст другой ошибки %j',
    async (details) => {
      const failure = Object.assign(new Error('Внутренняя ошибка'), conflict, details);
      await expect(remove(action, failure)).rejects.toMatchObject({
        status: 500,
        message: expect.stringContaining('Изменения отменены.'),
      });
    },
  );
});
