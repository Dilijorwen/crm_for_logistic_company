/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import { createMockServer, type ExtendedAgent, type MockServer } from '@nocobase/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganizationStructureModule } from '../composition/OrganizationStructureModule';

const postgres = process.env.DB_DIALECT === 'postgres';
const run = !postgres || process.env.ORGANIZATION_POSTGRES_INTEGRATION === '1';

describe.runIf(run)('employee role editing through users:update', () => {
  let app: MockServer;
  let editor: ExtendedAgent;
  let other: ExtendedAgent;
  beforeAll(async () => {
    if (postgres && !process.env.DB_TEST_PREFIX?.startsWith('organization_test')) {
      throw new Error('Use an isolated organization_test database');
    }
    app = await createMockServer({
      registerActions: true,
      acl: true,
      plugins: [
        'acl',
        'error-handler',
        'field-sort',
        'users',
        'ui-schema-storage',
        'data-source-main',
        'auth',
        'data-source-manager',
        'collection-tree',
        'system-settings',
      ],
    });
    new OrganizationStructureModule({ app, db: app.db } as unknown as Plugin).initialize();
    const admin = await app.db.getRepository('users').findOne({ filterByTk: 1 });
    editor = await app.agent().login(admin, 'root');
    other = await app.agent().login(admin, 'root');
    for (const name of ['office', 'finance', 'transport']) {
      await app.db.getRepository('roles').create({ values: { name } });
    }
  });

  afterAll(async () => {
    await app?.destroy();
  });

  async function employee(name: string) {
    const user = await app.db.getRepository('users').create({
      values: { email: name + '@example.invalid', roles: [{ name: 'office' }, { name: 'finance' }] },
    });
    return String(user.get('id'));
  }

  async function roles(id: string) {
    const assignments: Model[] = await app.db.getRepository('rolesUsers').find({ filter: { userId: id } });
    return assignments.map((row) => row.get('roleName')).sort();
  }

  function save(agent: ExtendedAgent, id: string, expected: string[], selected: string[]) {
    return agent
      .post('/users:update?filterByTk=' + id)
      .set('X-Expected-Employee-Roles', encodeURIComponent(JSON.stringify(expected)))
      .send({ roles: selected });
  }

  it('prevents a stale editor from restoring a revoked grant or dropping a new one', async () => {
    const id = await employee('stale-editor');
    expect((await save(editor, id, ['office', 'finance'], ['office'])).status).toBe(200);
    expect(await roles(id)).toEqual(['office']);
    expect((await save(other, id, ['finance', 'office'], ['finance', 'office', 'transport'])).status).toBe(409);
    expect(await roles(id)).toEqual(['office']);
    expect((await save(other, id, ['office'], ['office', 'transport'])).status).toBe(200);
    expect((await save(editor, id, ['office'], [])).status).toBe(409);
    expect(await roles(id)).toEqual(['office', 'transport']);
  });

  it('accepts empty snapshots and leaves standard NocoBase requests compatible', async () => {
    const id = await employee('empty-editor');
    expect((await editor.post('/users:update?filterByTk=' + id).send({ roles: [] })).status).toBe(200);
    expect((await save(other, id, [], ['office'])).status).toBe(200);
    expect((await save(other, id, [], ['finance'])).status).toBe(409);
    expect(await roles(id)).toEqual(['office']);
  });

  it('rejects malformed snapshots before changing the assignments', async () => {
    const id = await employee('bad-editor');
    const result = await editor
      .post('/users:update?filterByTk=' + id)
      .set('X-Expected-Employee-Roles', '%invalid')
      .send({ roles: [] });
    expect(result.status).toBe(400);
    expect((await save(editor, id, ['finance', 'finance'], [])).status).toBe(400);
    expect(await roles(id)).toEqual(['finance', 'office']);
  });

  it('rolls back the entire stale edit and leaves unrelated user updates compatible', async () => {
    const id = await employee('mixed-editor');
    const url = '/users:update?filterByTk=' + id;
    expect((await editor.post(url).send({ nickname: 'Before' })).status).toBe(200);
    const result = await other
      .post(url)
      .set('X-Expected-Employee-Roles', encodeURIComponent(JSON.stringify(['office'])))
      .send({ nickname: 'After', roles: [] });
    expect(result.status).toBe(409);
    const user = await app.db.getRepository('users').findOne({ filterByTk: id });
    expect(user.get('nickname')).toBe('Before');
    expect(await roles(id)).toEqual(['finance', 'office']);
  });

  it.runIf(postgres)('holds existing assignments until the association update completes', async () => {
    const id = await employee('concurrent-revocation');
    let unlocked: number | undefined;
    const probe = async (user: Model) => {
      if (String(user.get('id')) !== id) return;
      unlocked = await app.db.sequelize.transaction(async (transaction) => {
        const rows = await app.db.getModel('rolesUsers').findAll({
          where: { userId: id },
          transaction,
          lock: transaction.LOCK.UPDATE,
          skipLocked: true,
        });
        return rows.length;
      });
    };
    app.db.on('users.beforeUpdate', probe);
    try {
      expect((await save(editor, id, ['finance', 'office'], ['office'])).status).toBe(200);
      expect(unlocked).toBe(0);
    } finally {
      app.db.off('users.beforeUpdate', probe);
    }
    expect(await roles(id)).toEqual(['office']);
  });

  it.runIf(postgres)('serializes competing writes on the employee row', async () => {
    const id = await employee('race-editor');
    const before = ['finance', 'office'];
    const results = await Promise.all([save(editor, id, before, ['office']), save(other, id, before, ['finance'])]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(await roles(id)).toEqual(results[0].status === 200 ? ['office'] : ['finance']);
  });
});
