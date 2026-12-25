/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { MessageSelectionBar } from '@log-company/plugin-communication-ui/client';
import type { ChatSelection } from '../model/useChatSelection';

export function SelectionBar({ selection }: { selection: ChatSelection }) {
  const { count, selected, files, clear, download, downloading, openForward } = selection;
  return (
    <MessageSelectionBar
      count={count}
      clear={clear}
      forward={() => openForward(selected)}
      fileCount={files.length}
      download={() => download(files)}
      downloading={downloading}
    />
  );
}
