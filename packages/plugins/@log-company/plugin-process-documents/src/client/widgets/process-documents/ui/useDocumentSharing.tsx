/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import React, { useState } from 'react';
import type { DocumentPreviewTarget } from '../../../entities/process-document';

type Source = NonNullable<DocumentPreviewTarget['chatSource']>;
export function useDocumentSharing<T>(target: (file: T) => DocumentPreviewTarget | undefined) {
  const [source, setSource] = useState<Source>();
  const Dialog = useAPIClient().app?.getComponent?.<{ source: Source; onClose(): void }>('SendFileLinksDialog', false);
  function action(file: T) {
    if (!Dialog) return;
    const value = target(file)?.chatSource;
    if (value && /^[1-9]\d*$/.test(value.id)) return () => setSource(value);
  }
  return { action, dialog: Dialog && source ? <Dialog source={source} onClose={() => setSource(undefined)} /> : null };
}
