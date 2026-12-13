/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Database } from '@nocobase/database';
import { ACL } from '@nocobase/acl';
import type { Context } from '@nocobase/actions';
import type { Plugin } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HandleDeletedUser } from '../../../application/HandleDeletedUser';
import { NocoBaseTransactionManager } from '../../../infrastructure/nocobase/NocoBaseTransactionManager';
import { NocoBaseChatMemberRepository } from '../../../infrastructure/persistence/nocobase/NocoBaseChatMemberRepository';
import { NocoBaseChatMessageRepository } from '../../../infrastructure/persistence/nocobase/NocoBaseChatMessageRepository';
import { NocoBaseChatRepository } from '../../../infrastructure/persistence/nocobase/NocoBaseChatRepository';
import { ChatUserHooks } from '../ChatUserHooks';
import { ChatOwnershipController } from '../../http/ChatOwnershipController';

describe('chat owner transfer on user deletion', () => {
  let db: Database;
  let handler: HandleDeletedUser;

  beforeEach(async () => {
    db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    db.collection({ name: 'users', timestamps: false, fields: [{ name: 'nickname', type: 'string' }] });
    await db.sync();
    for (const sql of [
      "insert into users(id, nickname) values (2,'Owner'),(3,'New'),(4,'Other'),(5,'Former')",
      'create table chats (id integer primary key,type text,title text,created_by_id integer,deleted_at datetime)',
      "insert into chats values(10,'group','Отдел',2,null),(11,'direct',null,2,null),(12,'group','Удалена',2,'2026-01-01')",
      'create table chat_members (id integer primary key, chat_id integer,user_id integer,member_name text,role text,left_at datetime)',
      "insert into chat_members values (20,10,2,'Owner','owner',null),(21,10,3,'New','member',null),(22,10,5,'Former','member','2026-01-01'),(23,11,2,'Owner','owner',null),(24,12,2,'Owner','owner',null)",
      'create table chat_messages (id integer primary key,author_id integer,deleted_by_id integer,text text)',
      "insert into chat_messages values(30,2,null,'History')",
    ])
      await db.sequelize.query(sql);
    const plugin = { db } as unknown as Plugin;
    handler = new HandleDeletedUser(
      new NocoBaseChatRepository(plugin),
      new NocoBaseChatMemberRepository(plugin),
      new NocoBaseChatMessageRepository(plugin),
      new NocoBaseTransactionManager(plugin),
      { now: () => new Date() },
    );
    new ChatUserHooks(plugin, handler).register();
  });
  afterEach(async () => {
    await db.close();
  });

  function terminate(chatOwnershipTransfers: unknown, filterByTk: string | string[] = '2') {
    return db.getRepository('users').destroy({
      filterByTk,
      context: {
        action: { resourceName: 'users', actionName: 'destroy', params: { filterByTk } },
        request: { body: { chatOwnershipTransfers } },
      },
    });
  }
  const transfer = [{ chatId: '10', memberId: '21' }];

  it('locks bulk user rows in key order in the deletion transaction', async () => {
    const lookup = vi.spyOn(db.getCollection('users').model, 'findAll');
    await db.getRepository('users').destroy({ filterByTk: [5, 4] });
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({
        attributes: ['id'],
        order: [['id', 'ASC']],
        lock: 'UPDATE',
        transaction: expect.anything(),
      }),
    );
    expect(await db.getRepository('users').count()).toBe(2);
  });

  it('keeps direct user sync for non-owners but refuses to orphan a group', async () => {
    const users = db.getRepository('users');
    const owner = await users.findOne({ filterByTk: '2' });
    const ordinary = await users.findOne({ filterByTk: '4' });
    await expect(owner.destroy()).rejects.toMatchObject({ status: 409 });
    await ordinary.destroy();
    expect(await users.count()).toBe(3);
  });

  it('scopes transfer choices by the native users:destroy ACL and exposes no history or unrelated members', async () => {
    const acl = new ACL();
    acl.define({ role: 'operator', actions: { 'users:destroy': { filter: { id: 2 } } } });
    const endpoint = new ChatOwnershipController({ db, app: { acl } } as unknown as Plugin, handler);
    async function lookup(userId: string, role: string) {
      const context = {
        db,
        get: () => undefined,
        state: { currentUser: { id: 4 }, currentRole: role, currentRoles: [role] },
        action: { params: { userId } },
        throw(status: number) {
          throw Object.assign(new Error('Denied'), { status });
        },
      } as unknown as Context;
      await endpoint.options(context, async () => {});
      return context.body;
    }
    await expect(lookup('2', 'other')).rejects.toMatchObject({ status: 403 });
    await expect(lookup('3', 'operator')).rejects.toMatchObject({ status: 403 });
    expect(await lookup('2', 'operator')).toEqual([
      { chatId: '10', title: 'Отдел', candidates: [{ memberId: '21', name: 'New' }] },
    ]);
    await db.sequelize.query("update chat_members set left_at='2026-01-01' where id=21");
    expect(await lookup('2', 'operator')).toEqual([{ chatId: '10', title: 'Отдел', candidates: [] }]);
    await expect(terminate(transfer)).rejects.toThrow(/добавьте/);
  });

  it('only accepts an explicit active successor and preserves the conversation', async () => {
    await terminate(transfer);
    expect(await db.getRepository('users').count()).toBe(3);
    const [owners] = await db.sequelize.query(
      "select user_id from chat_members where chat_id=10 and role='owner' and left_at is null",
    );
    expect(owners).toEqual([{ user_id: 3 }]);
    expect((await db.sequelize.query('select text,author_id from chat_messages'))[0]).toEqual([
      { text: 'History', author_id: null },
    ]);
  });

  it.each(
    [
      undefined,
      [],
      [{ chatId: '10', memberId: '20' }],
      [{ chatId: '10', memberId: '22' }],
      [{ chatId: '11', memberId: '21' }],
      [...transfer, ...transfer],
    ].map((choices) => ({ choices })),
  )('rejects a missing, stale or invalid choice ($choices)', async ({ choices }) => {
    await expect(terminate(choices)).rejects.toMatchObject({ status: 409 });
    expect(await db.getRepository('users').count()).toBe(4);
  });

  it('rejects bulk destruction of both owners, even without individual hooks requested', async () => {
    await db.sequelize.query("update chat_members set role='owner' where id=21");
    await expect(
      db.getRepository('users').destroy({ filterByTk: [2, 3], individualHooks: false }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await db.getRepository('users').count()).toBe(4);
  });

  it('does not transfer to someone included in a bulk dismissal', async () => {
    await expect(terminate(transfer, ['2', '3'])).rejects.toMatchObject({ status: 409 });
    expect(await db.getRepository('users').count()).toBe(4);
  });

  it('rolls back changes when a later user hook fails', async () => {
    db.on('users.afterDestroy', () => {
      throw new Error('rollback');
    });
    await expect(terminate(transfer)).rejects.toThrow('rollback');
    expect(await db.getRepository('users').count()).toBe(4);
    expect((await db.sequelize.query('select role from chat_members where id=21'))[0]).toEqual([{ role: 'member' }]);
    expect((await db.sequelize.query('select author_id from chat_messages'))[0]).toEqual([{ author_id: 2 }]);
  });

  it('does not require a replacement if another owner remains', async () => {
    await db.sequelize.query("update chat_members set role='owner' where id=21");
    await terminate(undefined);
    expect(await db.getRepository('users').count()).toBe(3);
  });
});
