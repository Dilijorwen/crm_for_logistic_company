/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useMemo } from 'react';
import { ScopedDocuments } from './ScopedDocuments';

export function CargoOrderDocuments({ orderId }: React.PropsWithChildren<{ orderId?: string }>) {
  const requestScope = useMemo(() => (orderId ? { cargoOrderId: orderId } : null), [orderId]);
  if (!requestScope) return null;
  return (
    <ScopedDocuments
      key={orderId}
      requestScope={requestScope}
      title={`Карго / КГ-${orderId}`}
      titleAsHeading
      folderActionsInMenu
      showRefresh={false}
    />
  );
}
