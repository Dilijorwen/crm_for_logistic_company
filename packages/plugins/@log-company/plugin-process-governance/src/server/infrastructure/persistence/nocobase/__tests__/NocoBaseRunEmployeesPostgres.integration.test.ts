/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import { createMockServer } from '@nocobase/test';
import { expect, it } from 'vitest';
import { NocoBaseLogisticsRepository } from '../NocoBaseLogisticsRepository';

const enabled = process.env.LOGISTICS_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';

it.runIf(enabled)('проверяет роли менеджера ТС в транзакции работающего сервера', async () => {
  if (
    !process.env.DB_DATABASE?.startsWith('logistics_test_') ||
    !process.env.DB_TEST_PREFIX?.startsWith('logistics_test')
  )
    throw new Error('Для проверки нужна отдельная база logistics_test_.');
  const app = await createMockServer({
    plugins: ['field-sort', 'users', 'acl', 'auth', 'data-source-manager', 'system-settings', 'ui-schema-storage'],
  });
  try {
    const { db } = app;
    const repository = new NocoBaseLogisticsRepository({ db } as Plugin);
    await db.getRepository('roles').create({ values: { name: 'manager', title: 'Менеджер' } });
    await db.sequelize.transaction(async (transaction) => {
      // Загруженные роли могут ссылаться на транзакцию с HTTP-контекстом Koa.
      Object.assign(transaction, { context: app.context });
      const user = await db.getRepository('users').create({
        values: { username: 'test-manager', roles: [{ name: 'manager' }] },
        transaction,
      });
      expect(await repository.getEmployeeRoleTitles(user.get('id'), transaction)).toContain('Менеджер');
    });
  } finally {
    await app.destroy();
  }
});
