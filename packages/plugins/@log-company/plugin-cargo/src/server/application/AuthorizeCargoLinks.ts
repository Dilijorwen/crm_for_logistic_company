/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export type CargoLinkCollection = 'russian_clients' | 'shipments' | 'our_companies';
export type CanLinkRecords = (collection: CargoLinkCollection, ids: string[]) => Promise<boolean>;

export class CargoLinkUnavailable extends Error {
  constructor() {
    super('Связанная запись недоступна. Проверьте клиента, поставку и компании-получатели.');
  }
}

export async function authorizeCargoLinks(
  changes: { client?: string; shipment?: string; companies?: string[] },
  canLink: CanLinkRecords,
): Promise<void> {
  const references: Array<[CargoLinkCollection, string[]]> = [
    ['russian_clients', changes.client ? [changes.client] : []],
    ['shipments', changes.shipment ? [changes.shipment] : []],
    ['our_companies', Array.from(new Set(changes.companies))],
  ];
  for (const [collection, ids] of references) {
    if (ids.length && !(await canLink(collection, ids))) throw new CargoLinkUnavailable();
  }
}
