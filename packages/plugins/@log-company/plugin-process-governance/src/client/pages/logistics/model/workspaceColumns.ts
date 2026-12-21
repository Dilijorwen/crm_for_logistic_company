/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { LogisticsWorkspaceView } from './workspace';

const RUN_COLUMNS = [
  'runNumber',
  'registrationNumber',
  'createdAt',
  'departureCity',
  'managers',
  'declarants',
  'parentRuns',
] as const;

const SHIPMENT_COLUMNS = [
  'shipmentNumber',
  'chineseClient',
  'company',
  'status',
  'invoiceNumber',
  'invoiceValue',
  'contract',
  'customsScheme',
  'customsWarehouse',
  'customsWarehouseStorageDate',
  'declarationNumber',
  'applicationNumber',
  'documentsInBadis',
  'customsPaymentsAmount',
  'ecoFee',
  'ktcAmount',
  'ntmCertificateGoods',
  'ntmSkkGoods',
  'ntmKfkGoods',
  'ntmHonestSignGoods',
  'ntmExportDeclarationRequired',
  'ntmHonestSignSum',
  'goodsCount',
  'enteredIn1c',
  'sentToClient',
  'additionalCheckResponseDeadline',
  'additionalCheckResponseDeadline60Days',
  'actualControl',
  'anosovDistributed',
  'managerComment',
] as const;

export type WorkspaceColumn = (typeof RUN_COLUMNS)[number] | (typeof SHIPMENT_COLUMNS)[number];

const VIEW_COLUMNS: Record<Exclude<LogisticsWorkspaceView, 'all'>, WorkspaceColumn[]> = {
  primary: [
    'runNumber',
    'registrationNumber',
    'managers',
    'declarants',
    'shipmentNumber',
    'chineseClient',
    'status',
    'declarationNumber',
  ],
  manager: [
    'runNumber',
    'registrationNumber',
    'departureCity',
    'managers',
    'shipmentNumber',
    'chineseClient',
    'company',
    'status',
    'invoiceNumber',
    'invoiceValue',
    'managerComment',
  ],
  declarant: [
    'runNumber',
    'registrationNumber',
    'declarants',
    'shipmentNumber',
    'chineseClient',
    'status',
    'customsScheme',
    'customsWarehouse',
    'declarationNumber',
    'applicationNumber',
    'additionalCheckResponseDeadline',
    'additionalCheckResponseDeadline60Days',
    'customsPaymentsAmount',
    'ktcAmount',
    'ntmHonestSignSum',
  ],
};

export function workspaceColumns(view: LogisticsWorkspaceView) {
  if (view === 'all') return { run: RUN_COLUMNS, shipment: SHIPMENT_COLUMNS };
  const selected = new Set(VIEW_COLUMNS[view]);
  return {
    run: RUN_COLUMNS.filter((key) => selected.has(key)),
    shipment: SHIPMENT_COLUMNS.filter((key) => selected.has(key)),
  };
}
