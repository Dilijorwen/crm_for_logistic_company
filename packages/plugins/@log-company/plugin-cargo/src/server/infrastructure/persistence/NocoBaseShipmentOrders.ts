/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database } from '@nocobase/database';
import type { Transaction } from 'sequelize';
import {
  CargoBindingDenied,
  type NewCargoOrder,
  type ShipmentOrderRepository,
} from '../../application/BindCargoOrders';
import { CargoLinkAccess, type CargoContext } from './CargoLinkAccess';

export class NocoBaseShipmentOrders implements ShipmentOrderRepository {
  private readonly access: CargoLinkAccess;

  constructor(
    private readonly db: Database,
    private readonly context: CargoContext,
    private readonly transaction: Transaction,
  ) {
    this.access = new CargoLinkAccess(db);
  }

  async canLinkShipment(id: string) {
    const shipment = await this.db.getModel('shipments').findByPk(id, {
      attributes: ['id'],
      transaction: this.transaction,
      lock: this.transaction.LOCK.SHARE,
    });
    return !!shipment && this.access.canLink('shipments', [id], this.context, this.transaction);
  }

  async lockEditableOrders(ids: string[]) {
    // Lock just the orders, in one order across requests. ACL scopes can contain outer joins.
    const rows = await this.db.getModel('cargo_orders').findAll({
      where: { id: ids },
      attributes: ['id', 'shipment_id'],
      order: [['id', 'ASC']],
      transaction: this.transaction,
      lock: this.transaction.LOCK.UPDATE,
    });
    for (const action of ['list', 'update'] as const) {
      if (!(await this.access.canLink('cargo_orders', ids, this.context, this.transaction, ['shipment_id'], action))) {
        return [];
      }
    }
    return rows.map((row) => ({
      id: String(row.get('id')),
      shipmentId: row.get('shipment_id') === null ? null : String(row.get('shipment_id')),
    }));
  }

  canCreateOrders() {
    return this.access.canCreateOrders(this.context);
  }

  async bind(ids: string[], shipmentId: string) {
    const saved = await this.db.getRepository('cargo_orders').update({
      filter: { id: { $in: ids }, shipment_id: null },
      values: { shipment_id: shipmentId },
      context: this.context,
      transaction: this.transaction,
    });
    return saved.length;
  }

  async create(order: NewCargoOrder, shipmentId: string) {
    const created = await this.db.getRepository('cargo_orders').create({
      values: { ...order, shipment_id: shipmentId },
      context: this.context,
      transaction: this.transaction,
    });
    const ids = [String(created.get('id'))];
    if (!(await this.access.canLink('cargo_orders', ids, this.context, this.transaction, [], 'create'))) {
      throw new CargoBindingDenied();
    }
  }
}
