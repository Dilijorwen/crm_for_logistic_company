/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Transaction } from '@nocobase/database';
import { UserDataResourceManager } from '@nocobase/plugin-user-data-sync';
import { MockDatabase, MockServer, createMockServer } from '@nocobase/test';
import PluginUserDataSyncServer from 'packages/plugins/@nocobase/plugin-user-data-sync/src/server/plugin';

describe('user data sync', () => {
  let app: MockServer;
  let db: MockDatabase;
  let resourceManager: UserDataResourceManager;

  beforeEach(async () => {
    app = await createMockServer({
      plugins: ['field-sort', 'user-data-sync', 'users'],
    });
    db = app.db;
    const plugin = app.pm.get('user-data-sync') as PluginUserDataSyncServer;
    resourceManager = plugin.resourceManager;
  });

  afterEach(async () => {
    await db.clean({ drop: true });
    await app.destroy();
  });

  it('should create user', async () => {
    await resourceManager.updateOrCreate({
      sourceName: 'test',
      dataType: 'user',
      matchKey: 'email',
      records: [
        {
          uid: '1',
          nickname: 'test',
          email: 'test@nocobase.com',
        },
      ],
    });
    const user = await db.getRepository('users').findOne({
      filter: {
        email: 'test@nocobase.com',
      },
    });
    expect(user).toBeTruthy();
    expect(user.nickname).toBe('test');
  });

  it('should update existing user when creating', async () => {
    const user = await db.getRepository('users').create({
      values: {
        email: 'test@nocobase.com',
      },
    });
    expect(user.nickname).toBeFalsy();
    await resourceManager.updateOrCreate({
      sourceName: 'test',
      dataType: 'user',
      matchKey: 'email',
      records: [
        {
          uid: '1',
          nickname: 'test',
          email: 'test@nocobase.com',
        },
      ],
    });
    const user2 = await db.getRepository('users').findOne({
      filter: {
        id: user.id,
      },
    });
    expect(user2).toBeTruthy();
    expect(user2.nickname).toBe('test');
  });

  it('shoud update user', async () => {
    await resourceManager.updateOrCreate({
      sourceName: 'test',
      dataType: 'user',
      matchKey: 'email',
      records: [
        {
          uid: '1',
          nickname: 'test',
          email: 'test@nocobase.com',
        },
      ],
    });
    const user = await db.getRepository('users').findOne({
      filter: {
        email: 'test@nocobase.com',
      },
    });
    expect(user).toBeTruthy();
    await resourceManager.updateOrCreate({
      sourceName: 'test',
      dataType: 'user',
      matchKey: 'email',
      records: [
        {
          uid: '1',
          nickname: 'test2',
          email: 'test@nocobase.com',
        },
      ],
    });
    const user2 = await db.getRepository('users').findOne({
      filter: {
        id: user.id,
      },
    });
    expect(user2).toBeTruthy();
    expect(user2.nickname).toBe('test2');
  });

  it('should update user custom field', async () => {
    const userCollection = db.getCollection('users');
    userCollection.addField('customField', { type: 'string' });
    await db.sync({
      alter: true,
    });
    await resourceManager.updateOrCreate({
      sourceName: 'test',
      dataType: 'user',
      matchKey: 'email',
      records: [
        {
          uid: '1',
          nickname: 'test',
          email: 'test@nocobase.com',
          customField: 'test',
        },
      ],
    });
    const user = await db.getRepository('users').findOne({
      filter: {
        email: 'test@nocobase.com',
      },
    });
    expect(user).toBeTruthy();
    expect(user.customField).toBe('test');
    await resourceManager.updateOrCreate({
      sourceName: 'test',
      dataType: 'user',
      matchKey: 'email',
      records: [
        {
          uid: '1',
          nickname: 'test',
          email: 'test@nocobase.com',
          customField: 'test2',
        },
      ],
    });
    const user2 = await db.getRepository('users').findOne({
      filter: {
        id: user.id,
      },
    });
    expect(user2).toBeTruthy();
    expect(user2.customField).toBe('test2');
  });
});

describe('user deletion from an external identity source', () => {
  let app: MockServer;
  let manager: UserDataResourceManager;

  beforeAll(async () => {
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
        'user-data-sync',
      ],
    });
    manager = (app.pm.get('user-data-sync') as PluginUserDataSyncServer).resourceManager;
  });

  afterAll(async () => {
    await app?.destroy();
  });

  const sync = (uid: string, email: string, isDeleted: boolean) =>
    manager.updateOrCreate({
      sourceName: 'employee-directory',
      dataType: 'user',
      matchKey: 'email',
      records: [{ uid, email, isDeleted }],
    });

  it.each([false, true])('makes deletion idempotent when the email is reused: %s', async (reused) => {
    const uid = reused ? 'reused' : 'vacant';
    const email = uid + '@example.invalid';
    const users = app.db.getRepository('users');
    const lookup = () => users.findOne({ filter: { email } });
    await sync(uid, email, false);
    expect(await lookup()).toBeTruthy();
    await sync(uid, email, true);
    expect(await lookup()).toBeFalsy();
    const successor = reused ? await users.create({ values: { email } }) : null;
    const result = await sync(uid, email, true);
    expect(result[0].detail.count.failed).toBe(0);
    expect((await lookup())?.get('id')).toEqual(successor?.get('id'));
    const [origin] = await manager.findOriginRecords({
      sourceName: 'employee-directory',
      sourceUks: [uid],
      dataType: 'user',
    });
    expect(origin.resources.filter((link) => link.resource === 'users')).toEqual([]);
  });

  it('does not match an unbound deletion to a local user by email', async () => {
    const email = 'local@example.invalid';
    const users = app.db.getRepository('users');
    const local = await users.create({ values: { email } });
    await sync('unknown', email, true);
    expect(await users.findOne({ filterByTk: local.id })).toBeTruthy();
  });

  it('keeps the binding when deletion is refused', async () => {
    const users = app.db.getRepository('users');
    const root = await users.findOne({ filterByTk: 1 });
    const email = root.get('email');
    await sync('protected', email, false);
    const result = await sync('protected', email, true);
    expect(result[0].detail.count.failed).toBe(1);
    expect(await users.findOne({ filterByTk: root.id })).toBeTruthy();
    const [origin] = await manager.findOriginRecords({
      sourceName: 'employee-directory',
      sourceUks: ['protected'],
      dataType: 'user',
    });
    expect(origin.resources.map((link) => String(link.resourcePk))).toEqual([String(root.id)]);
  });

  it('rolls back changes by earlier deletion hooks if a later hook rejects the termination', async () => {
    const users = app.db.getRepository('users');
    const email = 'cancelled@example.invalid';
    await sync('cancelled', email, false);
    const employee = await users.findOne({ filter: { email } });
    const marker = await users.create({ values: { email: 'marker@example.invalid', nickname: 'Before' } });
    let updated = false;
    const first = async (user: Model, { transaction }: { transaction?: Transaction }) => {
      if (user.get('email') !== email) return;
      await app.db.getModel('users').update({ nickname: 'After' }, { where: { id: marker.id }, transaction });
      updated = true;
    };
    const reject = (user: Model) => {
      if (user.get('email') === email) throw new Error('Deletion blocked');
    };
    app.db.on('users.beforeDestroy', first);
    app.db.on('users.beforeDestroy', reject);
    try {
      const result = await sync('cancelled', email, true);
      expect(updated).toBe(true);
      expect(result[0].detail.count.failed).toBe(1);
      expect(await users.findOne({ filterByTk: employee.id })).toBeTruthy();
      expect((await users.findOne({ filterByTk: marker.id })).get('nickname')).toBe('Before');
    } finally {
      app.db.off('users.beforeDestroy', first);
      app.db.off('users.beforeDestroy', reject);
    }
    await sync('cancelled', email, true);
    expect(await users.findOne({ filterByTk: employee.id })).toBeFalsy();
  });

  it('forgets a missing user without creating a replacement and still accepts a later hire', async () => {
    const email = 'rehired@example.invalid';
    const users = app.db.getRepository('users');
    await sync('rehire', email, false);
    await users.destroy({ filter: { email } });
    await sync('rehire', email, true);
    expect(await users.count({ filter: { email } })).toBe(0);
    await sync('rehire', email, false);
    expect(await users.count({ filter: { email } })).toBe(1);
  });
});
