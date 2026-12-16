/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Model } from '@nocobase/database';
import type { Transaction } from 'sequelize';
import { authorizeCargoLinks, CargoLinkUnavailable } from '../../application/AuthorizeCargoLinks';
import {
  assertCargoRowsCurrent,
  assertPaymentCompanyRemovable,
  CargoOrderConflict,
  cargoGoods,
  cargoIdentifier,
  cargoPayments,
  InvalidCargoOrder,
  validateCargoFinances,
} from '../../domain/CargoOrder';
import { CargoLinkAccess, type CargoContext } from '../../infrastructure/persistence/CargoLinkAccess';

interface HookOptions {
  context?: CargoContext;
  transaction?: Transaction;
}

export function registerCargoOrderHooks(db: Database): void {
  const access = new CargoLinkAccess(db);
  db.on('our_companies.beforeBulkDestroy', (options: { individualHooks?: boolean }) => {
    options.individualHooks = true;
  });
  db.on('our_companies.beforeDestroy', async (model: Model, { transaction }: HookOptions) => {
    try {
      assertPaymentCompanyRemovable(await access.paymentCompanyInUse(String(model.get('id')), transaction));
    } catch (error) {
      if (error instanceof CargoOrderConflict) throw Object.assign(error, { status: 409, statusCode: 409 });
      throw error;
    }
  });
  db.on('cargo_orders.beforeSave', async (model: Model, { context, transaction }: HookOptions) => {
    try {
      const changed = (field: string) => model.isNewRecord || model.changed(field);
      const client = changed('client_id') ? cargoIdentifier(model.get('client_id')) : undefined;
      const shipment =
        changed('shipment_id') && model.get('shipment_id') != null
          ? cargoIdentifier(model.get('shipment_id'))
          : undefined;
      if (model.isNewRecord && model.get('id') != null)
        throw new InvalidCargoOrder('Номер заказа присваивается автоматически.');
      const fields = (['goods', 'payments'] as const).filter(changed);
      if (!model.isNewRecord && transaction && fields.length) {
        const orderId = String(model.get('id'));
        const body = context?.request?.body as { cargoOriginalRows?: unknown } | undefined;
        const hasSnapshot = Object.prototype.hasOwnProperty.call(body ?? {}, 'cargoOriginalRows');
        if (hasSnapshot && !(await access.canLink('cargo_orders', [orderId], context, transaction, fields))) {
          throw new CargoLinkUnavailable();
        }
        // The ACL whitelist applies to persisted fields. The original form snapshot is comparison-only.
        const original = hasSnapshot
          ? body?.cargoOriginalRows
          : Object.fromEntries(fields.map((field) => [field, model.previous(field)]));
        assertCargoRowsCurrent(fields, original, await access.lockOrderRows(orderId, fields, transaction));
      }
      validateCargoFinances(model.get(), model.isNewRecord ? undefined : model.previous('china_purchase_rate'));
      if (changed('goods')) model.set('goods', cargoGoods(model.get('goods')));
      const payments = changed('payments') ? cargoPayments(model.get('payments')) : undefined;
      if (payments) model.set('payments', payments);
      await authorizeCargoLinks(
        { client, shipment, companies: payments?.map((payment) => String(payment.company_id)) },
        (collection, ids) => access.canLink(collection, ids, context, transaction),
      );
    } catch (error) {
      if (error instanceof CargoOrderConflict) throw Object.assign(error, { status: 409, statusCode: 409 });
      if (!(error instanceof InvalidCargoOrder || error instanceof CargoLinkUnavailable)) throw error;
      const status = error instanceof CargoLinkUnavailable ? 403 : 422;
      throw Object.assign(new Error(error.message), { status, statusCode: status });
    }
  });
}
