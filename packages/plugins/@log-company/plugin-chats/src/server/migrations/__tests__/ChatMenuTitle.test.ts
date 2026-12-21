/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Database, type MigrationContext } from '@nocobase/database';
import { expect, it } from 'vitest';
import RegisterChatsMenu from '../20260717131000-register-chats-menu';
import FixChatsMenuTitle from '../20261220010000-fix-chats-menu-title';

it('исправляет только штатное название меню чатов и сохраняет настройки при повторном обновлении', async () => {
  const db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
  try {
    db.collection({
      name: 'desktopRoutes',
      fields: [
        { name: 'schemaUid', type: 'string' },
        { name: 'title', type: 'string' },
        { name: 'type', type: 'string' },
        { name: 'icon', type: 'string' },
        { name: 'options', type: 'json' },
      ],
    });
    await db.sync();
    const context: MigrationContext = { db, queryInterface: db.sequelize.getQueryInterface(), sequelize: db.sequelize };
    const routes = db.getRepository('desktopRoutes');
    const filter = { schemaUid: 'lcchatsmain' };
    const fix = new FixChatsMenuTitle(context);
    await fix.up();
    expect(await routes.count()).toBe(0);
    await new RegisterChatsMenu(context).up();
    const original = await routes.findOne({ filter });
    const title = original.get('title');
    await routes.create({ values: { schemaUid: 'another', title, type: 'link' } });

    await fix.up();
    const updated = await routes.findOne({ filter });
    expect(updated.get('title')).toBe('Чаты');
    expect(updated.get('options')).toEqual(original.get('options'));
    expect((await routes.findOne({ filter: { schemaUid: 'another' } })).get('title')).toBe(title);

    await routes.update({ filter, values: { title: 'Обсуждения' } });
    await fix.up();
    expect((await routes.findOne({ filter })).get('title')).toBe('Обсуждения');
  } finally {
    await db.close();
  }
});
