/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Alert, Button } from 'antd';
import React, { useState } from 'react';

export function VehicleSaveResult({
  reloadRequired,
  retry,
  children,
}: React.PropsWithChildren<{ reloadRequired: boolean; retry(): Promise<unknown> }>) {
  const [loading, setLoading] = useState(false);
  async function reload() {
    setLoading(true);
    try {
      await retry();
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      {reloadRequired && (
        <Alert
          type="warning"
          message="Изменения сохранены. Не удалось загрузить обновлённые данные ТС."
          action={
            <Button loading={loading} onClick={reload}>
              Повторить загрузку
            </Button>
          }
        />
      )}
      <div hidden={reloadRequired}>{children}</div>
    </>
  );
}
