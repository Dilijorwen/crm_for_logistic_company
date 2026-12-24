/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ACL, type RoleActionParams } from '@nocobase/acl';
import { Database, type Model } from '@nocobase/database';
import { Resourcer } from '@nocobase/resourcer';
import type { Plugin } from '@nocobase/server';
import Koa from 'koa';
import bodyParser from 'koa-bodyparser';
import { once } from 'node:events';
import type { Server } from 'node:http';
import supertest from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cargoOrders from '../../../collections/cargoOrders';
import russianClients from '../../../collections/russianClients';
import { registerCargoOrderHooks } from '../../hooks/CargoOrderHooks';
import { registerCargoBinding } from '../registerCargoBinding';

describe('привязка заказов карго к карточке ДТ', () => {
  let db: Database;
  let acl: ACL;
  let app: Koa;
  let server: Server;
  const goods = [{ name: 'Товар', quantity: 1 }];
  const draft = { client_id: '1', goods };
  const path = '/api/cargo_orders:bindToShipment';
  const save = (values: object) => supertest(server).post(path).send(values);
  const links = async () =>
    (await db.getRepository('cargo_orders').find({ sort: ['id'] })).map((order: Model) => order.get('shipment_id'));

  beforeEach(async () => {
    db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    db.collection({ name: 'shipments' });
    db.collection(russianClients);
    db.collection(cargoOrders);
    registerCargoOrderHooks(db);
    await db.sync();
    for (let i = 0; i < 2; i++) await db.getRepository('shipments').create({ values: {} });
    await db.getRepository('russian_clients').create({ values: { name: 'Тестовый клиент' } });
    await db.getRepository('cargo_orders').create({ values: [draft, draft] });

    acl = new ACL();
    acl.define({
      role: 'operator',
      actions: {
        'shipments:list': { filter: { id: 1 } },
        'russian_clients:list': {},
        'cargo_orders:list': { fields: ['id'], appends: ['shipment'] },
        'cargo_orders:update': { fields: ['shipment'] },
        'cargo_orders:create': { fields: ['client', 'goods', 'shipment'] },
      },
    });
    const resourceManager = new Resourcer({ prefix: '/api' });
    resourceManager.use(acl.middleware(), { tag: 'acl' });
    registerCargoBinding({ db, app: { acl, resourceManager, logger: { error: vi.fn() } } } as unknown as Plugin);
    resourceManager.define({ name: 'cargo_orders' });
    app = new Koa();
    app.silent = true;
    app.context.db = db;
    app.use(bodyParser());
    app.use(async (ctx, next) => {
      if (!ctx.get('x-anonymous')) ctx.state.currentUser = { id: 1 };
      ctx.state.currentRole = 'operator';
      await next();
    });
    app.use(resourceManager.middleware());
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
  });

  afterEach(async () => {
    server?.close();
    await db.close();
  });

  it('привязывает все выбранные заказы один раз, не трогает повторно и не меняет другие поля', async () => {
    const changed = vi.fn();
    db.on('cargo_orders.afterUpdate', changed);
    const selection = { shipmentId: '1', orderIds: ['2', 1, '1'] };
    await save(selection).expect(200, { count: 2 });
    await save(selection).expect(200, { count: 2 });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(await links()).toEqual([1, 1]);
    expect((await db.getRepository('cargo_orders').findOne({ filterByTk: 1 })).get('goods')).toEqual(goods);
  });

  it('отклоняет некорректный выбор и лишние поля', async () => {
    await supertest(server).get(path).expect(405);
    for (const orderIds of [
      [],
      [null],
      [1, '2x'],
      [Number.MAX_SAFE_INTEGER + 1],
      ['9223372036854775808'],
      Array(201).fill('1'),
    ]) {
      await save({ shipmentId: '1', orderIds }).expect(400);
    }
    await save({ shipmentId: 0, orderIds: [1] }).expect(400);
    await save({ shipmentId: 1, orderIds: [1], drafts: [draft] }).expect(400);
    expect(await links()).toEqual([null, null]);
  });

  it('отменяет привязку при недоступной ДТ, пропавшем заказе или конфликтующей связи', async () => {
    await save({ shipmentId: 2, orderIds: [1] }).expect(403);
    await save({ shipmentId: 3, orderIds: [1] }).expect(403);
    await save({ shipmentId: 1, orderIds: [1, 3] }).expect(403);
    await db.getRepository('cargo_orders').update({ filterByTk: 2, values: { shipment_id: 2 } });
    await save({ shipmentId: 1, orderIds: [1, 2] }).expect(409);
    expect(await links()).toEqual([null, 2]);
  });

  it('требует авторизацию и разрешение на изменение заказов', async () => {
    const values = { shipmentId: 1, orderIds: [1, 2] };
    await save(values).set('x-anonymous', '1').expect(403);
    acl.getRole('operator').revokeAction('cargo_orders:update');
    await save(values).expect(403);
    expect(await links()).toEqual([null, null]);
  });

  it.each([
    ['list', { fields: ['goods'] }],
    ['list', { except: ['shipment_id'] }],
    ['update', { fields: ['goods'] }],
    ['update', { blacklist: ['shipment'] }],
    ['list', { filter: { id: 1 } }],
    ['update', { filter: { id: 1 } }],
  ] satisfies [string, RoleActionParams][])(
    'учитывает права %s на поля и отдельные заказы %j',
    async (action, params) => {
      const role = acl.getRole('operator');
      role.revokeAction('cargo_orders:' + action);
      role.grantAction('cargo_orders:' + action, params);
      await save({ shipmentId: 1, orderIds: [1, 2] }).expect(403);
      expect(await links()).toEqual([null, null]);
    },
  );

  it('откатывает обновление первого заказа при ошибке второго, скрывает внутреннюю ошибку', async () => {
    let count = 0;
    db.on('cargo_orders.afterUpdate', () => {
      if (++count === 2) throw new Error('test internal error');
    });
    const response = await save({ shipmentId: 1, orderIds: [1, 2] }).expect(500);
    expect(response.text).not.toContain('test internal error');
    expect(count).toBe(2);
    expect(await links()).toEqual([null, null]);
  });

  function saveTogether(orders: unknown[], orderIds = ['1']) {
    const context = {
      state: { currentUser: { id: 1 } },
      get: () => undefined,
      throw: app.context.throw,
      can: (options: { resource: string; action: string }) => acl.can({ ...options, role: 'operator' }),
    };
    return db.sequelize.transaction((transaction) =>
      db.emitAsync('logistics.saveShipmentCargo', { context, transaction, shipmentId: '1', orderIds, drafts: orders }),
    );
  }

  it('создаёт и привязывает заказы в транзакции редактора процесса', async () => {
    await saveTogether([draft]);
    expect(await links()).toEqual([1, null, 1]);
  });

  it('откатывает привязку и создание при недоступном клиенте или запрещённом поле', async () => {
    await expect(saveTogether([draft, { ...draft, client_id: '99' }])).rejects.toMatchObject({ status: 403 });
    await expect(saveTogether([{ ...draft, status: 'issued' }])).rejects.toMatchObject({ status: 400 });
    const role = acl.getRole('operator');
    role.revokeAction('cargo_orders:create');
    role.grantAction('cargo_orders:create', { fields: ['client', 'goods'] });
    await expect(saveTogether([draft])).rejects.toMatchObject({ status: 403 });
    expect(await links()).toEqual([null, null]);
  });
});
