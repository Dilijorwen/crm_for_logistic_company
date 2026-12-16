/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { documentRecordId } from '../../../../contracts/processDocuments';
import { isCargoReferenceUnavailable, useCargoFolderTitles } from './useCargoFolderTitles';

export const ShipmentCargoRevision = createContext(0);

interface LinkedOrder {
  id: string | number;
  shipment_id?: string | number | null;
  client_id?: string | number | null;
  client?: { id?: string | number } | null;
  shipment?: { id?: string | number } | null;
}

interface OrderFolder {
  id: string;
  clientId?: string;
}

export function useShipmentCargoFolders(shipmentId?: string) {
  const api = useAPIClient();
  const revision = useContext(ShipmentCargoRevision);
  const role = api.auth?.role;
  const token = api.auth?.token;
  const [selected, setSelected] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(
    () => ({ shipmentId, role, token, revision, attempt }),
    [shipmentId, role, token, revision, attempt],
  );
  const [result, setResult] = useState<{ query: typeof query; orders: OrderFolder[]; error?: boolean }>();

  useEffect(() => {
    let current = true;
    setSelected(undefined);
    if (!query.shipmentId) return;
    async function read(id: string) {
      try {
        const response = await api.resource('cargo_orders').list(
          {
            fields: ['id', 'shipment_id', 'client_id'],
            appends: ['client.id', 'shipment.id'],
            filter: { shipment_id: id },
            sort: ['-id'],
            paginate: false,
          },
          { skipNotify: true },
        );
        const rows: LinkedOrder[] = response.data.data;
        const orders: OrderFolder[] = [];
        for (const row of rows) {
          const orderId = documentRecordId(row.id);
          const linkedId = row.shipment_id === undefined ? row.shipment?.id : row.shipment_id;
          if (!orderId || documentRecordId(linkedId) !== id) continue;
          orders.push({ id: orderId, clientId: documentRecordId(row.client_id ?? row.client?.id) });
        }
        if (current) setResult({ query, orders });
      } catch (error) {
        if (current) setResult({ query, orders: [], error: !isCargoReferenceUnavailable(error) });
      }
    }
    read(query.shipmentId);
    return () => {
      current = false;
    };
  }, [api, query]);
  const active = result?.query === query ? result : undefined;
  const clientIds = useMemo(
    () => [...new Set(active?.orders.flatMap(({ clientId }) => (clientId ? [clientId] : [])))],
    [active],
  );
  const titles = useCargoFolderTitles(clientIds);
  const order = active?.orders.find(({ id }) => id === selected);
  const close = useCallback(() => setSelected(undefined), []);
  return {
    folders: (active?.orders ?? []).map(({ id, clientId }) => ({
      id: 'order:' + id,
      title: titles.title(id, clientId),
      open: () => setSelected(id),
    })),
    orderId: order?.id,
    orderTitle: order && titles.title(order.id, order.clientId),
    close,
    loading: !!shipmentId && !active,
    error: active?.error
      ? 'Не удалось загрузить папки заказов карго'
      : titles.error
        ? 'Не удалось загрузить имена клиентов'
        : undefined,
    retry: titles.error ? titles.retry : () => setAttempt((previous) => previous + 1),
  };
}
