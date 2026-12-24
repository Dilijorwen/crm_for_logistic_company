/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Application } from '@nocobase/client';
import React, { createContext, useContext } from 'react';
import type { WorkspaceViewHost } from '../lib';

export interface WorkspaceCargoOrder {
  id: string;
  label: string;
  status?: string;
  statusColor?: string;
  billed?: string;
  received?: string;
}

export interface CargoCardDetails {
  label: string;
  vehicle?: string;
  vehicles: string[];
  invoice?: string;
  declaration?: string;
  application?: string;
  invoiceValue?: string;
  customsPayments?: string;
}

export interface WorkspaceCargoDraft {
  orderIds: string[];
  orders: { client_id: string; goods: { name: string; quantity: number }[] }[];
  disabled?: boolean;
  onChange(orderIds: string[], orders: WorkspaceCargoDraft['orders']): void;
  onEditing(editing: boolean): void;
}

export interface WorkspaceCargoData {
  byShipment: ReadonlyMap<string, readonly WorkspaceCargoOrder[]>;
  loading: boolean;
  retry?: () => void;
  open: (orderId: string) => void;
  activeOrderId?: string;
  editor?: React.ReactNode;
  creation?: React.ReactNode;
  close?: () => void;
  canCreate?: boolean;
  canBind?: boolean;
  renderDraft?: (draft: WorkspaceCargoDraft, children?: React.ReactNode) => React.ReactNode;
  saving?: boolean;
  dirty?: boolean;
}

export interface CargoWorkspaceProps {
  inline?: boolean;
  cards?: ReadonlyMap<string, CargoCardDetails>;
  shipmentIds: string[];
  cardNumbers?: Record<string, number>;
  render: (data?: WorkspaceCargoData) => React.ReactNode;
}

const CargoContext = createContext<WorkspaceCargoData | undefined>(undefined);

export function useWorkspaceCargo() {
  return useContext(CargoContext);
}

export function WorkspaceCargoProvider({
  host,
  shipmentIds,
  cardNumbers,
  inline,
  cards,
  children,
}: React.PropsWithChildren<
  Omit<CargoWorkspaceProps, 'render'> & {
    host: WorkspaceViewHost;
  }
>) {
  const app: Application | undefined = host.context.app;
  const Orders = app?.getComponent?.<CargoWorkspaceProps>('CargoWorkspace', false);
  if (!Orders) return <>{children}</>;
  return (
    <Orders
      inline={inline}
      cards={cards}
      shipmentIds={shipmentIds}
      cardNumbers={cardNumbers}
      render={(data) => <CargoContext.Provider value={data}>{children}</CargoContext.Provider>}
    />
  );
}
