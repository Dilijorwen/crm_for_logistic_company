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
  createdAt?: string;
  canUpdate?: boolean;
  id: Identifier;
  client?: Reference;
  shipment?: Shipment;
}
export type Page<T> = { data: T[]; meta: { count: number } };

type ListParams = {
  page: number;
  pageSize: number;
  sort?: string[];
  filter?: object;
  appends?: string[];
  fields?: string[];
};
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

export async function listUnboundOrders(
  api: APIClient,
  page: number,
  search: string,
  access: { client: boolean; status: boolean },
) {
  const term = search.trim();
  const number = term.replace(/^(?:КГ\s*[-№]?\s*|№\s*)/i, '');
  const conditions = [
    ...(isCargoIdentifier(number) ? [{ id: number }] : []),
    ...(term && access.client ? [{ 'client.name': { $includes: term } }] : []),
  ];
  if (term && !conditions.length) return { data: [], meta: { count: 0 } };
  return list<Order>(api, 'cargo_orders', {
    page,
    pageSize: 20,
    sort: ['-id'],
    fields: ['id', 'shipment_id', ...(access.client ? ['client_id'] : []), ...(access.status ? ['status'] : [])],
    appends: access.client ? ['client'] : [],
    filter: { shipment_id: { $empty: true }, ...(term && { $or: conditions }) },
  });
}

export async function bindCargoOrders(api: APIClient, shipmentId: Identifier, orderIds: readonly Identifier[]) {
  if (!isCargoIdentifier(shipmentId) || !orderIds.length || !orderIds.every(isCargoIdentifier))
    throw new CargoSaveError('Выберите заказы и карточку ДТ.');
  const ids = [...new Set(orderIds.map(String))];
  try {
    const result = await api.resource('cargo_orders').bindToShipment({ values: { shipmentId, orderIds: ids } });
    if (result.data?.data?.count !== ids.length)
      throw new CargoSaveError('Сервер не подтвердил привязку всех заказов. Обновите список.');
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status === 409)
      throw new CargoOrderConflict('Один из заказов уже привязан к другой карточке ДТ. Обновите список.');
    if (status === 403 || status === 404)
      throw new CargoSaveError('Карточка ДТ или выбранные заказы недоступны для привязки.');
    throw error;
  }
}

function matchesOrder(value: unknown, id: Identifier) {
  return isCargoIdentifier(value) && String(value) === String(id);
}

export type LinkedOrder = Pick<Order, 'id' | 'shipment_id' | 'client' | 'billed_rub' | 'billed_usd' | 'payments'> &
  Partial<Pick<Order, 'status' | 'client_id'>>;

export async function listLinkedOrders(
  api: APIClient,
  shipmentIds: string[],
  fields: {
    client: boolean;
    status: boolean;
    billedRub?: boolean;
    billedUsd?: boolean;
    payments?: boolean;
    inline?: boolean;
  },
  isCurrent: () => boolean,
) {
  const ids = [...new Set(shipmentIds.filter(isCargoIdentifier))];
  const orders = new Map<string, LinkedOrder>();
  const pageSize = 100;
  for (let offset = 0; offset < ids.length; offset += pageSize) {
    const batch = ids.slice(offset, offset + pageSize);
    let received = 0;
    for (let page = 1; isCurrent(); page++) {
      const { data, meta } = await list<LinkedOrder>(api, 'cargo_orders', {
        page,
        pageSize,
        sort: ['id'],
        fields: [
          'id',
          'shipment_id',
          ...(fields.status ? ['status'] : []),
          ...(fields.client ? ['client_id'] : []),
          ...(fields.billedRub ? ['billed_rub'] : []),
          ...(fields.billedUsd ? ['billed_usd'] : []),
          ...(fields.payments ? ['payments'] : []),
        ],
        appends: fields.client && !fields.inline ? ['client'] : [],
        filter: { shipment_id: { $in: batch } },
      });
      if (!isCurrent()) return [];
      if (!Number.isSafeInteger(meta?.count) || meta.count < 0) throw new Error('Не удалось получить число заказов.');
      for (const order of data) {
        if (isCargoIdentifier(order.id) && batch.includes(String(order.shipment_id)))
          orders.set(String(order.id), order);
      }
      received += data.length;
      if (!data.length || received >= meta.count) break;
    }
  }
  if (fields.inline && fields.client && isCurrent()) {
    const ids = [...new Set([...orders.values()].map((row) => String(row.client_id)).filter(isCargoIdentifier))];
    const names = await directoryNames(api, 'russian_clients', ids);
    for (const order of orders.values()) {
      const id = String(order.client_id);
      const name = names.get(id);
      order.client = name ? { id, name } : undefined;
    }
  }
  return [...orders.values()];
}

export async function getOrder(api: APIClient, id: Identifier, inline = false): Promise<Order> {
  if (!isCargoIdentifier(id)) throw new Error('Не удалось определить номер заказа.');
  const { data } = await api
    .resource('cargo_orders', undefined, { 'X-With-ACL-Meta': '1' })
    .get({ filterByTk: id, appends: inline ? [] : ['client'] });
  if (!matchesOrder(data?.data?.id, id)) throw new Error('Не удалось определить номер заказа.');
  const updateIds: unknown = data.meta?.allowedActions?.update;
  return {
    ...data.data,
    canUpdate: Array.isArray(updateIds) && updateIds.some((allowedId: unknown) => matchesOrder(allowedId, id)),
  };
}

export async function createOrder(
  api: APIClient,
  values: Pick<OrderValues, 'client_id' | 'goods' | 'shipment_id'>,
): Promise<Order> {
  const result = await api.resource('cargo_orders').create({ values });
  const created: Order = result.data?.data;
  if (!isCargoIdentifier(created?.id)) {
    throw new CargoSaveError('Сервер не вернул номер заказа. Проверьте список заказов перед повторным созданием.');
  }
  return created;
}

export class CargoSaveError extends Error {}
export class CargoOrderConflict extends CargoSaveError {}

export async function updateOrder(
  api: APIClient,
  order: Order,
  values: Partial<OrderValues>,
  expectedShipmentId?: string,
) {
  if (!isCargoIdentifier(order.id)) throw new CargoSaveError('Не удалось определить номер заказа.');
  const cargoOriginalRows = {
    ...(values.goods && { goods: order.goods }),
    ...(values.payments && { payments: order.payments ?? [] }),
  };
  try {
    const { data } = await api.resource('cargo_orders').update({
      filterByTk: order.id,
      ...(expectedShipmentId && { filter: { shipment_id: expectedShipmentId } }),
      values: Object.keys(cargoOriginalRows).length ? { ...values, cargoOriginalRows } : values,
    });
    if (!Array.isArray(data?.data) || data.data.length !== 1 || !matchesOrder(data.data[0]?.id, order.id)) {
      if (expectedShipmentId)
        throw new CargoOrderConflict(
          'Заказ перемещён в другую карточку ДТ, удалён или больше недоступен. Скопируйте свои изменения перед обновлением.',
        );
      throw new CargoSaveError('Заказ удалён или недоступен. Скопируйте введённые данные и обновите список заказов.');
    }
  } catch (error) {
    if ((error as { response?: { status?: number } })?.response?.status === 409) {
      throw new CargoOrderConflict(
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
export async function directoryNames(api: APIClient, directory: Directory, ids: string[]) {
  const names = new Map<string, string>();
  const pageSize = 100;
  for (let offset = 0; offset < ids.length; offset += pageSize) {
    try {
      const result = await list<Reference>(api, directory, {
        page: 1,
        pageSize,
        fields: ['id', 'name'],
        filter: { id: { $in: ids.slice(offset, offset + pageSize) } },
      });
      for (const item of result.data) if (item.name) names.set(String(item.id), item.name);
    } catch (error) {
      if ((error as { response?: { status?: number } })?.response?.status === 403) return new Map<string, string>();
      throw error;
    }
  }
  return names;
}

export async function getReference(api: APIClient, resource: Directory, id: Identifier): Promise<Reference> {
  return (await api.resource(resource).get({ filterByTk: id, fields: ['id', 'name'] })).data.data;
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
      { application_number: { $includes: term } },
      { 'chinese_client.name': { $includes: term } },
      { 'runs.vehicle.registration_number': { $includes: term } },
    ],
  };
}
