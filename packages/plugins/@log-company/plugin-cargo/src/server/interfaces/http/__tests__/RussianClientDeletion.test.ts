/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import actions from '@nocobase/actions';
import { Database } from '@nocobase/database';
import { ResourceManager } from '@nocobase/resourcer';
import Koa from 'koa';
import supertest from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import cargoOrders from '../../../collections/cargoOrders';
import russianClients from '../../../collections/russianClients';
import { registerRussianClientDeleteErrors } from '../registerRussianClientDeleteErrors';

describe('удаление из справочника «Русские»', () => {
  let db: Database;
  let app: Koa;

  beforeEach(async () => {
    db = new Database({ dialect: 'sqlite', storage: ':memory:', logging: false });
    db.collection({ name: 'shipments' });
    db.collection(russianClients);
    db.collection(cargoOrders);
    await db.sync();

    const resourceManager = new ResourceManager({ prefix: '/api' });
    resourceManager.registerActionHandler('destroy', actions.destroy);
    resourceManager.define({ name: russianClients.name, actions: ['destroy'] });
    registerRussianClientDeleteErrors({ resourceManager });
    app = new Koa({ silent: true });
    app.context.db = db;
    app.use(resourceManager.middleware());
  });

  afterEach(async () => db.close());

  it('объясняет ограничение связей и удаляет клиента после переназначения заказа', async () => {
    const clients = db.getRepository('russian_clients');
    const orders = db.getRepository('cargo_orders');
    const linked = await clients.create({ values: { name: 'Связанный клиент' } });
    const replacement = await clients.create({ values: { name: 'Другой клиент' } });
    const order = await orders.create({ values: { client_id: linked.get('id'), goods: [] } });
    const removeClient = () =>
      supertest(app.callback())
        .post('/api/russian_clients:destroy')
        .query({ filterByTk: JSON.stringify([linked.get('id')]) });

    const blocked = await removeClient().expect(409);
    expect(blocked.text).toContain('используется в других записях');
    expect(blocked.text).toContain('заказы карго');
    expect(await clients.count()).toBe(2);
    expect(await orders.count()).toBe(1);

    await orders.update({ filterByTk: order.get('id'), values: { client_id: replacement.get('id') } });
    expect((await removeClient()).status).toBeLessThan(300);
    expect(await clients.count()).toBe(1);
    expect(await orders.count()).toBe(1);
  });

  it('объясняет ограничение при связи клиента с другой коллекцией', async () => {
    const references = db.collection({
      name: 'client_references',
      fields: [{ type: 'belongsTo', name: 'client', target: russianClients.name, onDelete: 'RESTRICT' }],
    });
    await references.sync();
    const client = await db.getRepository(russianClients.name).create({ values: { name: 'Связанный клиент' } });
    await references.repository.create({ values: { client: client.get('id') } });

    const blocked = await supertest(app.callback())
      .post('/api/russian_clients:destroy')
      .query({ filterByTk: client.get('id') })
      .expect(409);

    expect(blocked.text).toContain('используется в других записях');
    expect(await references.repository.count()).toBe(1);
    expect(await db.getRepository(russianClients.name).count()).toBe(1);
  });
});
