/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ACL } from '@nocobase/acl';
import actions from '@nocobase/actions';
import { createMockDatabase, Database, type Model } from '@nocobase/database';
import { randomUUID } from 'node:crypto';
import PluginACLServer from '@nocobase/plugin-acl';
import { Resourcer } from '@nocobase/resourcer';
import Koa from 'koa';
import bodyParser from 'koa-bodyparser';
import { once } from 'node:events';
import supertest from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BindCargoOrders } from '../../../application/BindCargoOrders';
import cargoOrders from '../../../collections/cargoOrders';
import russianClients from '../../../collections/russianClients';
import { CargoOrderConflict } from '../../../domain/CargoOrder';
import type { CargoContext } from '../../../infrastructure/persistence/CargoLinkAccess';
import { NocoBaseShipmentOrders } from '../../../infrastructure/persistence/NocoBaseShipmentOrders';
import { registerCargoOrderHooks } from '../CargoOrderHooks';

describe('сохранение и доступ к связанным записям карго', () => {
  const postgres = process.env.CARGO_POSTGRES_INTEGRATION === '1' && process.env.DB_DIALECT === 'postgres';
  let db: Database;
  let schema: string;
  const goods = [{ name: 'Груз', quantity: 1 }];
  beforeEach(async () => {
    if (postgres) {
      if (
        !process.env.DB_DATABASE?.startsWith('cargo_test_') ||
        !process.env.DB_TEST_PREFIX?.startsWith('cargo_test')
      ) {
        throw new Error('Для проверки нужна отдельная база cargo_test_.');
      }
      schema = 'cargo_fixture_' + randomUUID().replaceAll('-', '');
      db = await createMockDatabase({ schema });
      db.on('afterConnect', async (client: { query(sql: string): Promise<unknown> }) => {
        await client.query('set search_path to ' + schema);
      });
    } else {
      db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    }
    for (const name of ['shipments', 'our_companies']) db.collection({ name });
    db.collection(russianClients);
    db.collection(cargoOrders);
    registerCargoOrderHooks(db);
    await db.sync();
    await db.getRepository('russian_clients').create({ values: { name: 'Тестовый клиент' } });
    await db.getRepository('shipments').create({ values: {} });
    await db.getRepository('our_companies').create({ values: {} });
  });
  afterEach(async () => {
    try {
      if (postgres && db) await db.sequelize.query('drop schema if exists ' + schema + ' cascade');
    } finally {
      await db?.close();
    }
  });

  const payment = { number: '1', date: '2026-11-02', amount: '10', company_id: '1', description: '' };
  const editContext = (cargoOriginalRows: unknown) => ({
    db,
    can: () => ({ params: {} }),
    state: { currentUser: { id: 1 } },
    get: () => undefined,
    request: { body: { cargoOriginalRows } },
  });

  it('ограничивает точность нового курса и сохраняет старый при изменении других полей', async () => {
    const orders = db.getRepository('cargo_orders');
    const base = { client_id: 1, goods, china_currency: 'CNY' };
    await expect(orders.create({ values: { ...base, china_purchase_rate: '12.1234' } })).rejects.toMatchObject({
      status: 422,
    });
    const order = await orders.create({ values: { ...base, china_purchase_rate: '12.123' } });
    const filterByTk = order.get('id');
    await order.update({ china_purchase_rate: '12.34567891' }, { hooks: false });
    await orders.update({ filterByTk, values: { upd_number: '224' } });
    expect(Number((await orders.findOne({ filterByTk })).get('china_purchase_rate'))).toBe(12.34567891);
    await expect(orders.update({ filterByTk, values: { china_purchase_rate: '12.0007' } })).rejects.toMatchObject({
      status: 422,
    });
    await orders.update({ filterByTk, values: { china_purchase_rate: '12.456' } });
    expect(Number((await orders.findOne({ filterByTk })).get('china_purchase_rate'))).toBe(12.456);
  });

  it('отклоняет устаревшие поступления и товары, но допускает независимую правку другого списка', async () => {
    const orders = db.getRepository('cargo_orders');
    const order = await orders.create({ values: { client_id: 1, goods, payments: [payment] } });
    const filterByTk = order.get('id');
    const original = await orders.findOne({ filterByTk });
    const first = [payment, { ...payment, number: '2' }];
    const second = [payment, { ...payment, number: '3' }];
    const paymentsContext = editContext({ payments: original.get('payments') });
    const goodsContext = editContext({ goods: original.get('goods') });
    await orders.update({ filterByTk, values: { payments: first }, context: paymentsContext });
    const otherGoods = [{ name: 'Другой груз', quantity: 3 }];
    await orders.update({ filterByTk, values: { goods: otherGoods }, context: goodsContext });
    await expect(
      orders.update({ filterByTk, values: { payments: second, upd_number: '99' }, context: paymentsContext }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      orders.update({ filterByTk, values: { goods: [...goods, ...otherGoods] }, context: goodsContext }),
    ).rejects.toMatchObject({ status: 409 });
    const actual = await orders.findOne({ filterByTk });
    expect(actual.get('payments')).toEqual(first);
    expect(actual.get('goods')).toEqual(otherGoods);
    expect(actual.get('upd_number')).toBeNull();
  });

  it.runIf(postgres)('сохраняет только одно из двух параллельных поступлений с одинаковым снимком', async () => {
    const orders = db.getRepository('cargo_orders');
    const order = await orders.create({ values: { client_id: 1, goods } });
    const filterByTk = order.get('id');
    const write = (number: string) =>
      orders.update({
        filterByTk,
        values: { payments: [{ ...payment, number }] },
        context: editContext({ payments: [] }),
      });
    const results = await Promise.allSettled([write('1'), write('2')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
    const saved = await orders.findOne({ filterByTk });
    expect(saved.get('payments')).toEqual([{ ...payment, number: results[0].status === 'fulfilled' ? '1' : '2' }]);
  });

  it.runIf(postgres)('разрешает только одну конкурентную привязку заказов к разным ДТ', async () => {
    await db.getRepository('shipments').create({ values: {} });
    const orders = db.getRepository('cargo_orders');
    await orders.create({
      values: [
        { client_id: 1, goods },
        { client_id: 1, goods },
      ],
    });
    const context = editContext({}) as unknown as CargoContext;
    const bind = (id: string, ids: string[]) =>
      db.sequelize.transaction((transaction) =>
        new BindCargoOrders(new NocoBaseShipmentOrders(db, context, transaction)).execute(id, ids),
      );
    const results = await Promise.allSettled([bind('1', ['1', '2']), bind('2', ['2', '1'])]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: expect.any(CargoOrderConflict),
    });
    const target = results[0].status === 'fulfilled' ? '1' : '2';
    expect((await orders.find()).map((order: Model) => String(order.get('shipment_id')))).toEqual([target, target]);
  });

  it('проверяет снимок при cargo_orders:update после очистки полей через ACL', async () => {
    const orders = db.getRepository('cargo_orders');
    const order = await orders.create({ values: { client_id: 1, goods, payments: [payment] } });
    const acl = new ACL();
    acl.define({
      role: 'operator',
      actions: {
        'cargo_orders:list': { fields: ['payments'] },
        'cargo_orders:update': { whitelist: ['payments'] },
        'our_companies:list': {},
      },
    });
    const resourcer = new Resourcer({ prefix: '/api' });
    resourcer.registerPreActionHandler('update', async ({ action }, next) => {
      const permission = acl.can({ roles: ['operator'], resource: 'cargo_orders', action: 'update' });
      if (!action || !permission) throw new Error('Не настроено разрешение на обновление заказа карго.');
      const { params } = permission;
      action.params.whitelist = params.whitelist;
      action.params.values = await PluginACLServer.prototype.sanitizeAssociationValues({
        acl,
        roles: ['operator'],
        db,
        resourceName: 'cargo_orders',
        actionName: 'update',
        values: action.params.values,
        updateAssociationValues: [],
        aclParams: params,
      });
      await next();
    });
    resourcer.define({ name: 'cargo_orders', actions: { update: actions.update } });
    const app = new Koa();
    app.context.db = db;
    app.context.can = (options: { resource: string; action: string }) => acl.can({ ...options, roles: ['operator'] });
    app.use(async (ctx, next) => {
      ctx.state.currentUser = { id: 1 };
      await next();
    });
    app.use(bodyParser());
    app.use(resourcer.middleware());
    const server = app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const agent = supertest(server);
      const url = '/api/cargo_orders:update?filterByTk=' + order.get('id');
      const first = [payment, { ...payment, number: '2' }];
      const snapshot = { payments: [payment], goods: [] };
      const response = await agent.post(url).send({ payments: first, goods: [], cargoOriginalRows: snapshot });
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject([{ id: order.get('id') }]);
      await agent.post(url).send({ payments: [], cargoOriginalRows: snapshot }).expect(409);
      await agent.post(url).send({ payments: [], cargoOriginalRows: {} }).expect(422);
      await agent.post(url).send({ payments: [], cargoOriginalRows: null }).expect(422);
      const saved = await orders.findOne({ filterByTk: order.get('id') });
      expect(saved.get('goods')).toEqual(goods);
      expect(saved.get('payments')).toEqual(first);
      await orders.destroy({ filterByTk: order.get('id') });
      await agent
        .post(url)
        .send({ payments: [], cargoOriginalRows: { payments: first } })
        .expect(200, []);
    } finally {
      server.close();
    }
  });

  it('отказывает в сверке платежей без доступа на чтение поля или самой строки', async () => {
    const orders = db.getRepository('cargo_orders');
    const order = await orders.create({ values: { client_id: 1, goods, payments: [payment] } });
    for (const params of [{ fields: ['goods'] }, { filter: { id: { $eq: 2 } } }]) {
      const context = { ...editContext({ payments: [] }), can: () => ({ params }) };
      await expect(
        orders.update({ filterByTk: order.get('id'), values: { payments: [] }, context }),
      ).rejects.toMatchObject({ status: 403 });
    }
  });

  it('не позволяет удалить получателя платежа, включая массовое удаление, до переназначения', async () => {
    const orders = db.getRepository('cargo_orders');
    const companies = db.getRepository('our_companies');
    const order = await orders.create({ values: { client_id: 1, goods, payments: [payment] } });
    await companies.create({ values: {} });
    await expect(companies.destroy({ filterByTk: [1, 2] })).rejects.toMatchObject({ status: 409 });
    expect(await companies.count()).toBe(2);
    await orders.update({ filterByTk: order.get('id'), values: { payments: [{ ...payment, company_id: '2' }] } });
    await companies.destroy({ filterByTk: 1 });
    expect(await companies.count()).toBe(1);
    await expect(companies.destroy({ filterByTk: 2, individualHooks: false })).rejects.toMatchObject({ status: 409 });
  });

  it('создаёт заказ без поставки, проверяет привязку и сохраняет платежи', async () => {
    const can = vi.fn().mockReturnValue({ params: {} });
    const context = { can, state: { currentUser: { id: 1 } }, get: () => undefined, db };
    const orders = db.getRepository('cargo_orders');
    const order = await orders.create({ context, values: { client_id: 1, goods } });
    expect(order.get('status')).toBe('calculation');
    expect(order.get('id')).toBeTruthy();
    const id = order.get('id') as string;
    const payments = [{ number: '0001', date: '2026-11-02', amount: 500.1, company_id: 1, description: 'Аванс' }];
    await orders.update({ filterByTk: id, values: { shipment_id: 1, payments }, context });
    const saved = await orders.findOne({ filterByTk: id });
    expect(saved.get('payments')).toEqual([{ ...payments[0], amount: '500.1', company_id: '1' }]);
    expect(can).toHaveBeenCalledWith({ resource: 'shipments', action: 'list' });
    expect(can).toHaveBeenCalledWith({ resource: 'our_companies', action: 'list' });
    await orders.update({ filterByTk: id, values: { shipment_id: null }, context });
    expect((await orders.findOne({ filterByTk: id })).get('shipment_id')).toBeNull();
  });

  it('отклоняет отсутствие права, недоступную строку и отсутствующую запись', async () => {
    const orders = db.getRepository('cargo_orders');
    const context = { db, state: { currentUser: { id: 1 } }, get: () => undefined, can: vi.fn() };
    context.can.mockReturnValue(null);
    const create = (clientId: number) => orders.create({ context, values: { client_id: clientId, goods } });
    await expect(create(1)).rejects.toMatchObject({ status: 403 });
    context.can.mockReturnValue({ params: { filter: { id: { $eq: 2 } } } });
    await expect(create(1)).rejects.toMatchObject({ status: 403 });
    context.can.mockReturnValue({ params: {} });
    await expect(create(404)).rejects.toMatchObject({ status: 403 });
    expect(await orders.count()).toBe(0);
  });

  it('применяет штатный отказ по области «Только свои», когда в справочнике нет поля создателя', async () => {
    const orders = db.getRepository('cargo_orders');
    const context = {
      db,
      state: { currentUser: { id: 1 } },
      get: () => undefined,
      can: ({ resource }: { resource: string }) =>
        resource === 'our_companies' ? { params: { filter: { createdById: 1 } } } : { params: {} },
    };
    const order = await orders.create({ context, values: { client_id: 1, goods } });
    const payments = [{ number: '1', date: '2026-11-02', amount: 10, company_id: 1 }];
    await expect(orders.update({ context, filterByTk: order.get('id'), values: { payments } })).rejects.toMatchObject({
      status: 403,
    });
    expect((await orders.findOne({ filterByTk: order.get('id') })).get('payments')).toEqual([]);
  });
});
