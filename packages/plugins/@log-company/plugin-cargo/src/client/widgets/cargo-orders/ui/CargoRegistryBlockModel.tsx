/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { BlockModel, TableBlockModel } from '@nocobase/client';
import { FlowModelRenderer, type FlowModel } from '@nocobase/flow-engine';
import { Skeleton } from 'antd';
import React, { createContext, useContext, useLayoutEffect, useState } from 'react';
import { applyRegistryTab, type Registration } from '../../../entities/cargo';
import { useCargoAccess } from '../model';
import { OrderLoadError } from './OrderElements';
import { CargoRegistry } from './CargoRegistry';

type Access = ReturnType<typeof useCargoAccess>;
const RegistryContext = createContext<Access | null>(null);

function RegistryTable({ table }: { table: TableBlockModel }) {
  const access = useCargoAccess();
  const canSplit = access.canRead('shipment_id');
  const [ready, setReady] = useState<{ table: TableBlockModel; canSplit: boolean }>();
  useLayoutEffect(() => {
    if (access.loading || access.error || table.context.flowSettingsEnabled) return;
    const tab: Registration | undefined = canSplit ? 'bound' : undefined;
    applyRegistryTab(table.resource, tab);
    table.resource.addRequestHeader('X-With-ACL-Meta', '1');
    Object.assign(table.rowSelectionProps, { preserveSelectedRowKeys: true });
    setReady({ table, canSplit });
  }, [table, canSplit, access.loading, access.error]);
  if (access.error) return <OrderLoadError retry={access.retry} />;
  if (!table.context.flowSettingsEnabled && (access.loading || ready?.table !== table || ready.canSplit !== canSplit))
    return <Skeleton active />;
  return (
    <RegistryContext.Provider value={access}>
      <FlowModelRenderer model={table as unknown as FlowModel} showFlowSettings />
    </RegistryContext.Provider>
  );
}

function RegistryView({ table, native }: { table: TableBlockModel; native: React.ReactElement }) {
  const access = useContext(RegistryContext);
  if (!access?.canList) return native;
  return <CargoRegistry table={table} native={native} access={access} />;
}

export class CargoRegistryBlockModel extends BlockModel {
  onInit(options: unknown) {
    super.onInit(options);
    this.context.defineMethod('decorateTableElement', (element: React.ReactElement, table: TableBlockModel) => {
      const native = this.subModels?.table;
      return native instanceof TableBlockModel && table.uid === native.uid ? (
        <RegistryView native={element} table={table} />
      ) : (
        element
      );
    });
  }

  render() {
    return this.context.flowSettingsEnabled ? super.render() : this.renderComponent();
  }

  renderComponent() {
    const table: unknown = this.subModels?.table;
    if (!(table instanceof TableBlockModel)) return <OrderLoadError message="Таблица заказов карго не настроена" />;
    return <RegistryTable table={table} />;
  }
}
CargoRegistryBlockModel.define({ label: 'Реестр заказов карго', hide: () => true });
