/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export { default } from './app/plugin';
export * from './app/plugin';
export * from './shared/lib';
export {
  WorkspaceEditorHeader,
  WorkspaceRegistryLayout,
  DecimalInput,
  formatDecimal,
  ProcessCardSummary,
  transportIcon,
  VehicleDocuments,
} from './shared/ui';
export type {
  CargoCardDetails,
  CargoWorkspaceProps,
  WorkspaceCargoData,
  WorkspaceCargoDraft,
  WorkspaceCargoOrder,
} from './shared/ui';
export * from './features/change-process-status';
export { openWorkspaceCreateProcess, openWorkspaceRun, openWorkspaceShipment } from './features/workspace-actions';
export { ClientProcessTable, ShipmentStatus } from './widgets/workspace-table';
export type { WorkspaceRow, WorkspaceTrip } from '../shared/workspace';
