/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { WorkspaceRow, WorkspaceTrip } from '../../../../shared/workspace';
import { workspaceRecordIds } from '../../../shared/lib';
import type { CargoCardDetails, ProcessCardTab, ShipmentNavigation } from '../../../shared/ui';

interface GraphCard extends ProcessCardTab {
  nodeId: string;
  owners: string[];
}

interface GraphVehicle {
  key: string;
  label: string;
  type?: string;
  city?: string;
  sources: { id: string; label: string }[];
}

export function processRelations(
  navigation: ShipmentNavigation,
  trip: WorkspaceTrip | undefined,
  rows: WorkspaceRow[],
  active: string,
) {
  const members = new Map(trip?.vehicles?.map((vehicle) => [vehicle.id, vehicle]));
  const tabs = new Map(navigation.vehicles.map((tab) => [tab.key, tab]));
  const vehicles = new Map<string, GraphVehicle>();
  const visited = new Set<string>();
  function visit(key: string) {
    const tab = tabs.get(key);
    if (!tab || visited.has(key)) return;
    visited.add(key);
    const record = members.get(key);
    const sources = (record?.sourceIds ?? []).flatMap((id) => {
      const source = tabs.get(id);
      if (!source || id === key) return [];
      visit(id);
      return [{ id, label: source.label }];
    });
    vehicles.set(key, {
      key,
      label: tab.label,
      type: record?.transport_type,
      city: record?.departure_city_name,
      sources,
    });
  }
  tabs.forEach(({ key }) => visit(key));

  const saved = new Map<string, WorkspaceRow>();
  for (const row of rows) {
    const id = workspaceRecordIds(row.id)?.shipmentId;
    if (id) saved.set(id, row);
  }
  function savedCard(id: string): ProcessCardTab {
    const row = saved.get(id);
    const number = trip?.cardNumbers?.[id] ?? row?.process_card_number;
    const label = number == null ? 'Карточка ДТ' : 'Карточка №' + number;
    return {
      key: id,
      shipmentId: id,
      label: row?.chinese_client_name ? label + ' · ' + row.chinese_client_name : label,
      invoice: typeof row?.invoice_number === 'string' ? row.invoice_number : undefined,
    };
  }
  const cards = new Map<string, GraphCard>();
  let selected: string | undefined;
  vehicles.forEach(({ key }) => {
    const live = navigation.tabs.get(key);
    const items = live?.cards ?? tabs.get(key)?.shipmentIds.map(savedCard) ?? [];
    for (const item of items) {
      // Draft keys are local to one vehicle. Only a saved card can be shared.
      const nodeId = item.shipmentId ?? key + ':' + item.key;
      const current = key === active && (live?.currentKey ?? items[0]?.key) === item.key;
      const previous = cards.get(nodeId);
      const owners = previous?.owners ?? [];
      owners.push(key);
      if (!previous || current) cards.set(nodeId, { ...item, nodeId, owners });
      if (current) selected = nodeId;
    }
  });
  const position = new Map([...vehicles.keys()].map((id, index) => [id, index]));
  const rank = (card: GraphCard) =>
    card.owners.reduce((total, owner) => total + (position.get(owner) ?? 0), 0) / card.owners.length;
  const ordered = [...cards.values()].sort((a, b) => rank(a) - rank(b));
  const details = new Map<string, CargoCardDetails>();
  const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : undefined);
  for (const card of ordered) {
    if (!card.shipmentId) continue;
    const row = saved.get(card.shipmentId);
    const owners = card.owners.flatMap((key) => vehicles.get(key)?.label ?? []);
    details.set(card.shipmentId, {
      label: card.label,
      vehicle: card.owners.includes(active) ? vehicles.get(active)?.label : owners[0],
      vehicles: owners,
      invoice: card.invoice,
      declaration: text(row?.declaration_number),
      application: text(row?.application_number),
      invoiceValue: text(row?.invoice_value),
      customsPayments: text(row?.customs_payments_amount),
    });
  }
  return { vehicles: [...vehicles.values()], cards: ordered, selected, details };
}
