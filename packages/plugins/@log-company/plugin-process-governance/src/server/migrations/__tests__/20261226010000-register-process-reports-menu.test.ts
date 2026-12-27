/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  createMockDatabase,
  type BelongsToManyRepository,
  type Database,
  type Model,
  type Transaction,
} from '@nocobase/database';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import RegisterProcessReportsMenu from '../20261226010000-register-process-reports-menu';
import { migrationContext } from './migrationContext';

describe('пункт меню «Отчёты»', () => {
  let db: Database;
  const filter = { schemaUid: 'lcprocessreports' };

  beforeEach(async () => {
    db = await createMockDatabase({ dialect: 'sqlite', storage: ':memory:' });
    db.collection({
      name: 'roles',
      autoGenId: false,
      fields: [{ type: 'string', name: 'name', primaryKey: true }],
    });
    db.collection({
      name: 'desktopRoutes',
      fields: [
        { type: 'string', name: 'title' },
        { type: 'string', name: 'schemaUid' },
        { type: 'string', name: 'icon' },
        { type: 'string', name: 'type' },
        { type: 'json', name: 'options' },
        {
          type: 'belongsToMany',
          name: 'roles',
          target: 'roles',
          through: 'rolesDesktopRoutes',
          foreignKey: 'desktopRouteId',
          otherKey: 'roleName',
          targetKey: 'name',
        },
      ],
    });
    await db.sync();
    await db.getRepository('roles').create({ values: [{ name: 'admin' }, { name: 'member' }] });
    // Reproduce plugin-client's allowNewMenu grants, including on unrelated menu entries.
    db.on('desktopRoutes.afterCreate', async (route: Model, { transaction }: { transaction: Transaction }) => {
      const roles = db.getRepository<BelongsToManyRepository>('desktopRoutes.roles', route.get('id'));
      await roles.add({ tk: ['admin', 'member'], transaction });
    });
  });

  afterEach(async () => db.close());

  it('создаёт один внутренний раздел без автоматической выдачи доступа другим ролям', async () => {
    const routes = db.getRepository('desktopRoutes');
    const files = await routes.create({ values: { schemaUid: 'files', title: 'Файлы' } });
    const migration = new RegisterProcessReportsMenu(migrationContext(db));
    await migration.up();
    await migration.up();
    const reports = await routes.find({ filter, appends: ['roles'] });
    expect(reports).toHaveLength(1);
    expect(reports[0].toJSON()).toMatchObject({
      title: 'Отчёты',
      type: 'link',
      icon: 'BarChartOutlined',
      options: { href: '/admin/process-reports', openInNewWindow: false },
      roles: [],
    });
    const otherRoles = db.getRepository<BelongsToManyRepository>('desktopRoutes.roles', files.get('id'));
    expect(await otherRoles.find()).toHaveLength(2);
  });

  it('сохраняет переименованный пункт и его настроенные роли при повторном запуске', async () => {
    const routes = db.getRepository('desktopRoutes');
    const route = await routes.create({ values: { ...filter, title: 'Мои показатели' } });
    await new RegisterProcessReportsMenu(migrationContext(db)).up();
    const existing = await routes.findOne({ filter, appends: ['roles'] });
    expect(existing.get('id')).toBe(route.get('id'));
    expect(existing.get('title')).toBe('Мои показатели');
    expect(existing.get('roles')).toHaveLength(2);
  });

  it('откатывает создание раздела при ошибке ограничения доступа', async () => {
    db.getModel('rolesDesktopRoutes').addHook('beforeBulkDestroy', () => {
      throw new Error('Ошибка изменения прав');
    });
    await expect(new RegisterProcessReportsMenu(migrationContext(db)).up()).rejects.toThrow('Ошибка изменения прав');
    expect(await db.getRepository('desktopRoutes').count({ filter })).toBe(0);
  });
});
