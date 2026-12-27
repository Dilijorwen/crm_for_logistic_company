/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export interface WorkspaceRow extends Record<string, unknown> {
  id: string;
  process_card_number?: number;
  workspaceHeader?: boolean;
}

export const WORKSPACE_QUICK_EDIT_FIELDS: ReadonlySet<string> = new Set([
  'registration_number',
  'transport_type',
  'status',
  'invoice_number',
  'invoice_value',
  'customs_scheme',
  'customs_warehouse_storage_date',
  'declaration_number',
  'application_number',
  'documents_in_badis',
  'customs_payments_amount',
  'eco_fee',
  'ktc_amount',
  'ntm_certificate_goods',
  'ntm_skk_goods',
  'ntm_kfk_goods',
  'ntm_honest_sign_goods',
  'ntm_export_declaration_required',
  'ntm_honest_sign_sum',
  'goods_count',
  'entered_in_1c',
  'sent_to_client',
  'additional_check_response_deadline',
  'additional_check_response_deadline_60_days',
  'actual_control',
  'anosov_distributed',
  'manager_comment',
]);

export interface WorkspaceRunLink {
  id: string;
  run_number?: number;
  registration_number?: string;
  transport_type?: string;
  departure_city_name?: string;
}

export interface WorkspaceTableMeta {
  editableShipmentFields?: string[];
  /** Omitted when update permissions have no row filter. */
  editableShipmentRows?: string[];
  shipmentCount: number;
  runTotals: Record<string, number>;
  shipmentRuns: Record<string, WorkspaceRunLink[]>;
  trips?: WorkspaceTrip[];
  tripCount?: number;
  vehicleCount?: number;
}

export interface WorkspaceProcessVehicle extends WorkspaceRunLink {
  sourceIds: string[];
  shipmentIds: string[];
}

export interface WorkspaceTrip {
  vehicles?: WorkspaceProcessVehicle[];
  cardNumbers?: Record<string, number>;
  number?: number;
  runIds: string[];
  shipmentCount: number;
}

export const WORKSPACE_TRIP_FILTERS = ['all', 'latest', 'latestTrip', 'single', 'multi'] as const;
export type WorkspaceTripFilter = (typeof WORKSPACE_TRIP_FILTERS)[number];
export type WorkspaceTripOrder = 'recent' | 'oldest';
export const WORKSPACE_RUN_VIEW_UID = 'lcwsrecordpopup';
export const WORKSPACE_CREATE_RUN_VIEW_UID = 'lclogworknewrun';
export const WORKSPACE_SHIPMENT_VIEW_UID = 'lcwsshippagepopup';
export const WORKSPACE_CREATE_SHIPMENT_VIEW_UID = 'lcwsnewshipment';
export const WORKSPACE_ATTACHED_SHIPMENT_IDS_FIELD = '_workspaceAttachedShipmentIds';
export const WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD = '_workspaceDetachedShipmentIds';

export const WORKSPACE_SHIPMENT_DOCUMENTS = '_workspaceShipmentDocuments';
export const WORKSPACE_CARGO_ORDER_IDS = '_workspaceCargoOrderIds';
export const WORKSPACE_CARGO_ORDERS = '_workspaceCargoOrders';

export const WORKSPACE_DELETION_PATH = '/admin/logistics-delete';
export const WORKSPACE_REPORTS_UID = 'lcprocessreports';
export const WORKSPACE_REPORTS_PATH = '/admin/process-reports';
export const WORKSPACE_ROUTE_UID = 'lclogworkspace';
export const WORKSPACE_PATH = `/admin/${WORKSPACE_ROUTE_UID}`;
export const WORKSPACE_DELETION_ACTION = 'LogisticsWorkspaceOpenDeletionActionModel';
