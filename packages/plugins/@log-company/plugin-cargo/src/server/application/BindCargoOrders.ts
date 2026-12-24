/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { CARGO_ORDER_BINDING_LIMIT, type CargoGoodsItem } from '../../contracts/cargo';
import { cargoGoods, cargoIdentifier, CargoOrderConflict, InvalidCargoOrder } from '../domain/CargoOrder';

export type NewCargoOrder = { client_id: string; goods: CargoGoodsItem[] };

export interface ShipmentOrderRepository {
  canLinkShipment(id: string): Promise<boolean>;
  lockEditableOrders(ids: string[]): Promise<Array<{ id: string; shipmentId: string | null }>>;
  canCreateOrders(): boolean;
  bind(ids: string[], shipmentId: string): Promise<number>;
  create(order: NewCargoOrder, shipmentId: string): Promise<void>;
}

export class CargoBindingDenied extends Error {
  constructor() {
    super('Карточка ДТ или один из заказов недоступны для привязки.');
  }
}

function newOrder(value: unknown): NewCargoOrder {
  if (
    !value ||
    typeof value !== 'object' ||
    !('client_id' in value) ||
    !('goods' in value) ||
    Object.keys(value).length !== 2
  )
    throw new InvalidCargoOrder('Укажите клиента и товары нового заказа.');
  return { client_id: cargoIdentifier(value.client_id), goods: cargoGoods(value.goods) };
}

export class BindCargoOrders {
  constructor(private readonly repository: ShipmentOrderRepository) {}

  async execute(shipment: unknown, orderIds: unknown, drafts: unknown = []) {
    const shipmentId = cargoIdentifier(shipment);
    if (
      !Array.isArray(orderIds) ||
      !Array.isArray(drafts) ||
      orderIds.length + drafts.length === 0 ||
      orderIds.length + drafts.length > CARGO_ORDER_BINDING_LIMIT
    ) {
      throw new InvalidCargoOrder(`Выберите от 1 до ${CARGO_ORDER_BINDING_LIMIT} заказов для привязки.`);
    }
    const ids = [...new Set(orderIds.map(cargoIdentifier))];
    const orders = drafts.map(newOrder);
    if ((orders.length && !this.repository.canCreateOrders()) || !(await this.repository.canLinkShipment(shipmentId))) {
      throw new CargoBindingDenied();
    }
    if (ids.length) {
      const editable = await this.repository.lockEditableOrders(ids);
      if (editable.length !== ids.length) throw new CargoBindingDenied();
      if (editable.some((order) => order.shipmentId !== null && order.shipmentId !== shipmentId)) {
        throw new CargoOrderConflict('Один из заказов уже привязан к другой карточке ДТ. Обновите список заказов.');
      }
      const free = editable.filter((order) => order.shipmentId === null).map((order) => order.id);
      if (free.length && (await this.repository.bind(free, shipmentId)) !== free.length) {
        throw new CargoOrderConflict('Состав заказов изменился. Обновите список заказов.');
      }
    }
    for (const order of orders) await this.repository.create(order, shipmentId);
    return { count: ids.length + orders.length };
  }
}
