/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import {
  isCargoIdentifier,
  type CargoCurrency,
  type CargoGoodsItem,
  type CargoPayment,
  type CargoStatus,
} from '../../../contracts/cargo';

export type Identifier = string | number;
export interface Reference {
  id: Identifier;
  name: string;
}

export type Directory = 'russian_clients' | 'our_companies';
export interface Shipment {
  id: Identifier;
  shipment_number: number;
  invoice_number?: string;
  declaration_number?: string;
  chinese_client?: Reference[];
  runs?: { run_number?: number; registration_number_input?: string; vehicle?: { registration_number?: string } }[];
}
export interface OrderValues {
  client_id: Identifier;
  status: CargoStatus;
  shipment_id?: Identifier | null;
  goods: CargoGoodsItem[];
  payments?: CargoPayment[];
  billed_rub?: string | null;
  billed_usd?: string | null;
  upd_number?: string | null;
  upd_date?: string | null;
  china_payment?: string | null;
  china_currency?: CargoCurrency | null;
  china_purchase_rate?: string | null;
  russia_costs?: string | null;
}
export interface Order extends OrderValues {
  canUpdate?: boolean;
  id: Identifier;
  client?: Reference;
  shipment?: Shipment;
}
export type Page<T> = { data: T[]; meta: { count: number } };

type ListParams = { page: number; pageSize: number; sort?: string[]; filter?: object; appends?: string[] };
async function list<T>(api: APIClient, resource: string, params: ListParams): Promise<Page<T>> {
  const response = await api.resource(resource).list(params);
  return response.data;
}

export function listOrders(api: APIClient, page: number, shipmentId?: Identifier) {
  return list<Order>(api, 'cargo_orders', {
    page,
    pageSize: 20,
    sort: ['-id'],
    appends: ['client', 'shipment'],
    ...(shipmentId !== undefined && { filter: { shipment_id: shipmentId } }),
  });
}

function matchesOrder(value: unknown, id: Identifier) {
  return isCargoIdentifier(value) && String(value) === String(id);
}

export async function getOrder(api: APIClient, id: Identifier): Promise<Order> {
  if (!isCargoIdentifier(id)) throw new Error('Не удалось определить номер заказа.');
  const { data } = await api
    .resource('cargo_orders', undefined, { 'X-With-ACL-Meta': '1' })
    .get({ filterByTk: id, appends: ['client'] });
  if (!matchesOrder(data?.data?.id, id)) throw new Error('Не удалось определить номер заказа.');
  const updateIds: unknown = data.meta?.allowedActions?.update;
  return {
    ...data.data,
    canUpdate: Array.isArray(updateIds) && updateIds.some((allowedId: unknown) => matchesOrder(allowedId, id)),
  };
}

export async function createOrder(api: APIClient, values: Pick<OrderValues, 'client_id' | 'goods'>): Promise<Order> {
  const result = await api.resource('cargo_orders').create({ values });
  const created: Order = result.data?.data;
  if (!isCargoIdentifier(created?.id)) {
    throw new CargoSaveError('Сервер не вернул номер заказа. Проверьте список заказов перед повторным созданием.');
  }
  return created;
}

export class CargoSaveError extends Error {}

export async function updateOrder(api: APIClient, order: Order, values: Partial<OrderValues>) {
  if (!isCargoIdentifier(order.id)) throw new CargoSaveError('Не удалось определить номер заказа.');
  const cargoOriginalRows = {
    ...(values.goods && { goods: order.goods }),
    ...(values.payments && { payments: order.payments ?? [] }),
  };
  try {
    const { data } = await api.resource('cargo_orders').update({
      filterByTk: order.id,
      values: Object.keys(cargoOriginalRows).length ? { ...values, cargoOriginalRows } : values,
    });
    if (!Array.isArray(data?.data) || data.data.length !== 1 || !matchesOrder(data.data[0]?.id, order.id)) {
      throw new CargoSaveError('Заказ удалён или недоступен. Скопируйте введённые данные и обновите список заказов.');
    }
  } catch (error) {
    if ((error as { response?: { status?: number } })?.response?.status === 409) {
      throw new CargoSaveError(
        'Товары или поступления изменены другим пользователем. Скопируйте свои изменения и откройте заказ заново.',
      );
    }
    throw error;
  }
}

export function listReferences(api: APIClient, resource: Directory, query: string, page: number) {
  return list<Reference>(api, resource, {
    page,
    pageSize: 20,
    sort: ['name', 'id'],
    ...(query && { filter: { name: { $includes: query } } }),
  });
}

export async function getReference(api: APIClient, resource: Directory, id: Identifier): Promise<Reference> {
  return (await api.resource(resource).get({ filterByTk: id, fields: ['id', 'name'] })).data.data;
}

export const shipmentAppends = ['chinese_client', 'runs', 'runs.vehicle'];
export async function getShipment(api: APIClient, id: Identifier): Promise<Shipment> {
  return (await api.resource('shipments').get({ filterByTk: id, appends: shipmentAppends })).data.data;
}

export function shipmentFilter(input: string) {
  const term = input.trim().replace(/^№\s*/, '');
  if (!term) return undefined;
  const shipmentNumber = /^\d+$/.test(term) ? Number(term) : NaN;
  return {
    $or: [
      ...(Number.isSafeInteger(shipmentNumber) && shipmentNumber <= 2147483647
        ? [{ shipment_number: shipmentNumber }]
        : []),
      { invoice_number: { $includes: term } },
      { declaration_number: { $includes: term } },
    ],
  };
}
export function listShipments(api: APIClient, query: string, page: number) {
  return list<Shipment>(api, 'shipments', {
    page,
    pageSize: 15,
    filter: shipmentFilter(query),
    appends: shipmentAppends,
    sort: ['-shipment_number'],
  });
}
