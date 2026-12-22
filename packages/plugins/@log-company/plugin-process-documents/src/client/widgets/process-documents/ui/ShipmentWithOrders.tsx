/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useApp } from '@nocobase/client';
import { Flex } from 'antd';
import React, { useState } from 'react';
import { ShipmentCargoRevision } from '../model/useShipmentCargoFolders';

export function ShipmentWithOrders({ shipmentId, children }: React.PropsWithChildren<{ shipmentId: string }>) {
  const Orders = useApp().getComponent?.<{ shipmentId: string; onOrderSaved(): void }>('CargoShipmentOrders', false);
  const [revision, setRevision] = useState(0);
  return (
    <Flex vertical gap="middle">
      {Orders && <Orders shipmentId={shipmentId} onOrderSaved={() => setRevision((value) => value + 1)} />}
      <ShipmentCargoRevision.Provider value={revision}>{children}</ShipmentCargoRevision.Provider>
    </Flex>
  );
}
