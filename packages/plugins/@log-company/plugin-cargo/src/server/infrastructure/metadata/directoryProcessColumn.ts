/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const clientDirectories = [
  {
    collectionName: 'chinese_clients',
    fieldPath: 'shipments',
    table: '667a4b32bc1',
    column: 'd68c569c3b8',
    grid: '92da139bc6f',
    detail: '5a0a8ea55f1',
  },
  {
    collectionName: 'russian_clients',
    fieldPath: 'cargo_orders',
    table: 'lccargoclientstable',
    column: 'lccargoclientscargo_orders',
    grid: 'lccargoclientsdetailsgrid',
    detail: 'lccargoclientsdetailscargo_orders',
  },
] as const;

export function directoryProcessItem({ detail, collectionName, fieldPath }: (typeof clientDirectories)[number]) {
  const use = 'ClientProcessLinksFieldModel';
  return {
    uid: detail,
    use: 'DetailsItemModel',
    stepParams: {
      fieldSettings: { init: { dataSourceKey: 'main', collectionName, fieldPath } },
      detailItemSettings: { showLabel: { showLabel: false }, model: { use } },
    },
    subModels: { field: { uid: detail + 'processes', use, props: { orders: fieldPath === 'cargo_orders' } } },
  };
}

export function directoryProcessColumn({ column, collectionName, fieldPath }: (typeof clientDirectories)[number]) {
  const orders = fieldPath === 'cargo_orders';
  const use = 'ClientProcessLinksFieldModel';
  return {
    uid: column,
    use: 'TableColumnModel',
    stepParams: {
      fieldSettings: { init: { dataSourceKey: 'main', collectionName, fieldPath } },
      tableColumnSettings: {
        model: { use },
        title: { title: orders ? 'Заказ · Процесс и ТС' : 'Процесс и ТС' },
        width: { width: orders ? 480 : 400 },
        quickEdit: { editable: false },
      },
    },
    subModels: { field: { uid: column + 'links', use, props: { orders } } },
  };
}
