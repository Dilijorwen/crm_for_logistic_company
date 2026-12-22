/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useMemo } from 'react';
import { Alert, Button } from 'antd';
import { documentRecordId, type DocumentIdentifier } from '../../../../contracts/processDocuments';
import { useCargoFolderTitles } from '../model/useCargoFolderTitles';
import { ScopedDocuments } from './ScopedDocuments';

export function CargoOrderDocuments({
  orderId,
  clientId,
  inline,
}: React.PropsWithChildren<{ orderId?: string; clientId?: DocumentIdentifier; inline?: boolean }>) {
  const id = orderId && !inline ? documentRecordId(clientId) : undefined;
  const clients = useMemo(() => (id ? [id] : []), [id]);
  const titles = useCargoFolderTitles(clients);
  const requestScope = useMemo(() => (orderId ? { cargoOrderId: orderId } : null), [orderId]);
  if (!requestScope) return null;
  return (
    <ScopedDocuments
      key={orderId}
      requestScope={requestScope}
      title={inline ? 'Документы заказа' : 'Карго / ' + titles.title(requestScope.cargoOrderId, id)}
      titleAsHeading={inline ? 'card' : true}
      folderActionsInMenu
      showRefresh={false}
    >
      {titles.error && (
        <Alert
          type="warning"
          message="Не удалось загрузить имя клиента"
          action={<Button onClick={titles.retry}>Повторить</Button>}
        />
      )}
    </ScopedDocuments>
  );
}
