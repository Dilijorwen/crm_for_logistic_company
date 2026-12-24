/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase } from '@nocobase/database';
import { expect, it } from 'vitest';
import { registerFlowModels, type FlowModelRepository } from '../../../../../__tests__/flowModels';
import Heading from '../20261224020000-cargo-registry-heading';

it('скрывает только стандартный заголовок реестра карго и сохраняет настройки дизайнера', async () => {
  const db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
  try {
    registerFlowModels(db);
    await db.sync();
    const models = db.getRepository<FlowModelRepository>('flowModels');
    const migration = new Heading({ db, sequelize: db.sequelize, queryInterface: db.sequelize.getQueryInterface() });
    const uid = 'lccargoorderspage';
    const page = { uid, use: 'RootPageModel' };
    const settings = { pageSettings: { general: { enableTabs: true } } };
    await migration.up();
    expect(await models.findModelById(uid)).toBeFalsy();
    await models.upsertModel({ ...page, stepParams: settings });
    await migration.up();
    await migration.up();
    expect(await models.findModelById(uid)).toMatchObject({
      ...page,
      stepParams: { pageSettings: { general: { displayTitle: false, enableTabs: true } } },
    });
    const custom = { pageSettings: { general: { displayTitle: true, title: 'Мои заказы' } } };
    await models.upsertModel({ ...page, stepParams: custom });
    await migration.up();
    expect(await models.findModelById(uid)).toMatchObject({ ...page, stepParams: custom });
  } finally {
    await db.close();
  }
});
