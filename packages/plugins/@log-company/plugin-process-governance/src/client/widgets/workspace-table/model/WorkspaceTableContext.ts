/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import type { WorkspaceViewHost } from '../../../shared/lib';
import type { WorkspaceRow } from '../../../../shared/workspace';
import type { WorkspaceRunGroup } from './workspaceGroups';

export interface WorkspaceTableState {
  table: WorkspaceViewHost;
  client?: { openRow?(row: WorkspaceRow): void };
  groups: WorkspaceRunGroup[];
  selectedRunId?: string;
  overviewRequest?: { target: string };
  selectedView?: 'vehicle' | 'process' | 'cargo';
  selectRun(id?: string, view?: 'vehicle' | 'process' | 'cargo', target?: string): void;
}

export const WorkspaceTableContext = React.createContext<WorkspaceTableState | null>(null);

export function useWorkspaceTable(): WorkspaceTableState {
  const context = React.useContext(WorkspaceTableContext);
  if (!context) throw new Error('Workspace table is not mounted');
  return context;
}
