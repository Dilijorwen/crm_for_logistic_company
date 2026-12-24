/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Plugin } from '@nocobase/server';
import type { Transaction } from 'sequelize';
import { BindCargoOrders, CargoBindingDenied } from '../../application/BindCargoOrders';
import { CargoOrderConflict, InvalidCargoOrder } from '../../domain/CargoOrder';
import type { CargoContext } from '../../infrastructure/persistence/CargoLinkAccess';
import { NocoBaseShipmentOrders } from '../../infrastructure/persistence/NocoBaseShipmentOrders';

interface ShipmentBinding {
  context: CargoContext;
  shipmentId: unknown;
  orderIds: unknown;
  drafts?: unknown;
  transaction: Transaction;
}

export function registerCargoBinding(plugin: Plugin) {
  const { db, app } = plugin;

  async function save({ context, transaction, shipmentId, orderIds, drafts }: ShipmentBinding) {
    if (!context?.state.currentUser) throw Object.assign(new Error('Войдите в CRM.'), { status: 401, statusCode: 401 });
    if (!transaction) context.throw(500, 'Не удалось сохранить заказы карго.');
    try {
      return await new BindCargoOrders(new NocoBaseShipmentOrders(db, context, transaction)).execute(
        shipmentId,
        orderIds,
        drafts,
      );
    } catch (error) {
      if (error instanceof InvalidCargoOrder) context.throw(400, error.message);
      if (error instanceof CargoBindingDenied) context.throw(403, error.message);
      if (error instanceof CargoOrderConflict) context.throw(409, error.message);
      if (error instanceof Error && 'status' in error) {
        if (error.status === 403) context.throw(403, 'Заказ или связанная запись недоступны для привязки.');
        if (error.status === 422) context.throw(422, 'Проверьте данные заказа карго.');
      }
      app.logger.error('[cargo] Ошибка сохранения привязки заказов', {
        requestId: context.state.requestId,
        name: error instanceof Error ? error.name : 'unknown',
      });
      context.throw(500, 'Не удалось сохранить заказы карго. Изменения отменены.');
    }
  }

  db.on('logistics.saveShipmentCargo', save);
  app.acl.allow('cargo_orders', 'bindToShipment', (context) =>
    Boolean(context.state.currentUser && context.can?.({ resource: 'cargo_orders', action: 'update' })),
  );
  app.resourceManager.registerActionHandler('cargo_orders:bindToShipment', async (ctx, next) => {
    const context = ctx as CargoContext;
    if (context.method !== 'POST') context.throw(405);
    if (!context.state.currentUser) context.throw(401);
    const values: unknown = context.action.params.values;
    if (
      !values ||
      typeof values !== 'object' ||
      !('shipmentId' in values) ||
      !('orderIds' in values) ||
      Object.keys(values).length !== 2
    ) {
      return context.throw(400, 'Выберите карточку ДТ и заказы карго.');
    }
    context.body = await db.sequelize.transaction((transaction) =>
      save({ context, transaction, shipmentId: values.shipmentId, orderIds: values.orderIds }),
    );
    await next();
  });
}
