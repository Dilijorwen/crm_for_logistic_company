/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { APIClient } from '@nocobase/client';
import type { MultiRecordResource } from '@nocobase/flow-engine';
import { listLinkedOrders, shipmentFilter, type Order, type Page } from './api';
import { loadCargoTransport, type CargoTransportInfo } from './transport';
import { relationIds } from './directoryLinks';

export type Registration = 'bound' | 'free';
const tabFilters = {
  bound: { shipment_id: { $notEmpty: true } },
  free: { shipment_id: { $empty: true } },
};
export type OrderResource = MultiRecordResource<Order>;

export function applyRegistryTab(resource: OrderResource, tab?: Registration) {
  const key = 'cargoShipment';
  if (tab) resource.addFilterGroup(key, tabFilters[tab]);
  else resource.removeFilterGroup(key);
  resource.setSelectedRows([]);
  resource.setPage(1);
}

export async function otherOrderCount(resource: OrderResource, tab: Registration) {
  // Replace only our own filter group. The designer scope and saved user filters still apply.
  const groups: unknown[] = resource.getFilter()?.$and ?? [];
  const filter = {
    $and: groups.map((group) => (group === tabFilters[tab] ? tabFilters[tab === 'bound' ? 'free' : 'bound'] : group)),
  };
  const searchTerm = resource.getRequestParameter('searchTerm');
  const { meta } = await resource.runAction<Pick<Order, 'id'>[], { count: number }>(
    searchTerm ? 'searchCurrentCollection' : 'list',
    {
      method: 'get',
      params: {
        filter: JSON.stringify(filter),
        page: 1,
        pageSize: 1,
        fields: ['id'],
        filterByTk: resource.getRequestParameter('filterByTk'),
        searchTerm,
        searchFields: resource.getRequestParameter('searchFields'),
      },
    },
  );
  const count: unknown = meta?.count;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
    throw new Error('Не удалось получить число заказов.');
  return count;
}

export type CargoCard = CargoTransportInfo & { id: string; orders: number };
export async function listCargoCards(
  api: APIClient,
  page: number,
  query: string,
  current: () => boolean,
): Promise<Page<CargoCard>> {
  const response = await api.resource('shipments').list({
    fields: ['id'],
    page,
    pageSize: 15,
    sort: ['-shipment_number'],
    filter: shipmentFilter(query),
  });
  const ids = relationIds(response.data.data);
  const [transport, orders] = await Promise.all([
    loadCargoTransport(api, ids),
    listLinkedOrders(api, ids, { client: false, status: false }, current),
  ]);
  const counts = new Map<string, number>();
  for (const order of orders) {
    const id = String(order.shipment_id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return {
    data: ids.flatMap((id) => {
      const info = transport.get(id);
      return info ? [{ id, ...info, orders: counts.get(id) ?? 0 }] : [];
    }),
    meta: response.data.meta,
  };
}
