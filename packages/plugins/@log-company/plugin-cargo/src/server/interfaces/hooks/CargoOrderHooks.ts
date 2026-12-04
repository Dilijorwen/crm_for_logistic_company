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
      validateCargoFinances(model.get());
      if (changed('goods')) model.set('goods', cargoGoods(model.get('goods')));
      const payments = changed('payments') ? cargoPayments(model.get('payments')) : undefined;
      if (payments) model.set('payments', payments);
      await authorizeCargoLinks(
        { client, shipment, companies: payments?.map((payment) => String(payment.company_id)) },
        (collection, ids) => access.canLink(collection, ids, context, transaction),
      );
    } catch (error) {
      if (!(error instanceof InvalidCargoOrder || error instanceof CargoLinkUnavailable)) throw error;
      const status = error instanceof CargoLinkUnavailable ? 403 : 422;
      throw Object.assign(new Error(error.message), { status, statusCode: status });
    }
  });
}
