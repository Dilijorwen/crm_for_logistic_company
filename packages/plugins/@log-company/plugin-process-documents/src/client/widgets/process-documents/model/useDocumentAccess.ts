/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useEffect, useState } from 'react';
import { getDocumentErrorText } from '../../../entities/process-document';

export function useDocumentAccess<T>(key: string | undefined, load: () => Promise<T> | undefined) {
  const [access, setAccess] = useState<{ key: string; permissions?: T; error?: string }>();
  useEffect(() => {
    if (key === undefined) return;
    const request = load();
    if (!request) return;
    let active = true;
    request
      .then((permissions) => {
        if (active) setAccess({ key, permissions });
      })
      .catch((reason) => {
        if (active) setAccess({ key, error: getDocumentErrorText(reason, 'Не удалось проверить доступ.') });
      });
    return () => {
      active = false;
    };
  }, [key, load]);
  return access?.key === key ? access : undefined;
}
