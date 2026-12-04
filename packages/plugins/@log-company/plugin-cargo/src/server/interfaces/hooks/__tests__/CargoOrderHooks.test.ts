/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Database } from '@nocobase/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cargoOrders from '../../../collections/cargoOrders';
import russianClients from '../../../collections/russianClients';
import { registerCargoOrderHooks } from '../CargoOrderHooks';

describe('сохранение и доступ к связанным записям карго', () => {
  let db: Database;
  const goods = [{ name: 'Груз', quantity: 1 }];
  beforeEach(async () => {
    db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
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
    await db.close();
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
