/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { cargoTableTools } from './cargoTableTools';

const resource = { dataSourceKey: 'main', collectionName: 'cargo_orders' };
const popupSettings = { openView: { ...resource, mode: 'dialog', size: 'large' } };
const createButton = { title: 'Новый заказ', type: 'primary', icon: 'PlusOutlined' };
const widths: Record<string, number> = {
  id: 148,
  createdAt: 114,
  client: 120,
  goods: 146,
  quantity: 134,
  status: 140,
  payments: 120,
  shipment: 232,
};

function orderPage(prefix: string, create: boolean) {
  return {
    uid: prefix + 'page',
    use: 'ChildPageModel',
    subModels: {
      tabs: [
        {
          uid: prefix + 'tab',
          use: 'ChildPageTabModel',
          stepParams: { pageTabSettings: { tab: { title: create ? 'Новый заказ карго' : 'Заказ карго' } } },
          subModels: {
            grid: {
              uid: prefix + 'grid',
              use: 'BlockGridModel',
              subModels: {
                items: [{ uid: prefix + 'editor', use: 'CargoOrderEditorBlockModel', props: { create } }],
              },
            },
          },
        },
      ],
    },
  };
}

function orderColumn(prefix: string, name: string, title: string, use: string, relatedLabel?: string) {
  const uid = prefix + 'col' + name;
  const fieldPath = name === 'quantity' ? 'goods' : name;
  const orderNumber = fieldPath === 'id';
  return {
    uid,
    use: 'TableColumnModel',
    stepParams: {
      fieldSettings: { init: { ...resource, fieldPath } },
      tableColumnSettings: {
        model: { use },
        width: { width: widths[name] },
        title: { title },
        ...(relatedLabel && { fieldNames: { label: relatedLabel } }),
      },
    },
    subModels: {
      field: {
        uid: uid + 'value',
        use,
        ...(relatedLabel && { props: { titleField: relatedLabel } }),
        stepParams: {
          displayFieldSettings: { clickToOpen: { clickToOpen: orderNumber } },
          ...(orderNumber && { popupSettings }),
        },
        ...(orderNumber && { props: { prefix: 'КГ-' }, subModels: { page: orderPage(prefix + 'open', false) } }),
      },
    },
  };
}

export function createCargoOrdersTable(uid: string) {
  const tools = cargoTableTools(uid);
  return {
    uid,
    use: 'TableBlockModel',
    stepParams: {
      resourceSettings: { init: resource },
      tableSettings: {
        showRowNumbers: { showIndex: false },
        tableDensity: { size: 'middle' },
        defaultSorting: { sort: [{ field: 'id', direction: 'desc' }] },
      },
    },
    subModels: {
      columns: [
        orderColumn(uid, 'id', 'Номер заказа', 'DisplayTextFieldModel'),
        orderColumn(uid, 'createdAt', 'Дата заказа', 'DisplayDateTimeFieldModel'),
        orderColumn(uid, 'client', 'Клиент', 'DisplayTextFieldModel', 'name'),
        orderColumn(uid, 'goods', 'Товары', 'DisplayJSONFieldModel'),
        orderColumn(uid, 'quantity', 'Количество, шт.', 'DisplayJSONFieldModel'),
        orderColumn(uid, 'status', 'Статус', 'DisplayEnumFieldModel'),
        orderColumn(uid, 'payments', 'К оплате, ₽', 'CargoPaymentTotalFieldModel'),
        orderColumn(uid, 'shipment', 'Перевозка', 'DisplayNumberFieldModel', 'shipment_number'),
      ],
      actions: [
        tools.filter,
        {
          ...tools.search,
          props: { ...tools.search.props, searchPlaceholder: 'Поиск заказов' },
          stepParams: { collectionSearchSettings: { appearance: { searchPlaceholder: 'Поиск заказов' } } },
        },
        {
          uid: uid + 'create',
          use: 'AddNewActionModel',
          props: createButton,
          stepParams: { buttonSettings: { general: createButton }, popupSettings },
          subModels: { page: orderPage(uid + 'new', true) },
        },
        tools.remove,
      ],
    },
  };
}

export const cargoOrdersTable = createCargoOrdersTable('lccargoordersblock');

export const cargoRegistry = {
  uid: 'lccargoregistry',
  use: 'CargoRegistryBlockModel',
  subModels: { table: cargoOrdersTable },
};
