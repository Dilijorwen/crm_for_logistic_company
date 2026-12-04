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
const createButton = { title: 'Добавить новый', type: 'primary', icon: 'PlusOutlined' };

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

function orderColumn(prefix: string, fieldPath: string, title: string, use: string, relatedLabel?: string) {
  const uid = prefix + 'col' + fieldPath;
  const orderNumber = fieldPath === 'id';
  return {
    uid,
    use: 'TableColumnModel',
    stepParams: {
      fieldSettings: { init: { ...resource, fieldPath } },
      tableColumnSettings: {
        model: { use },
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
      tableSettings: { defaultSorting: { sort: [{ field: 'id', direction: 'desc' }] } },
    },
    subModels: {
      columns: [
        orderColumn(uid, 'id', 'Заказ', 'DisplayTextFieldModel'),
        orderColumn(uid, 'client', 'Клиент', 'DisplayTextFieldModel', 'name'),
        orderColumn(uid, 'status', 'Этап', 'DisplayEnumFieldModel'),
        orderColumn(uid, 'shipment', 'Поставка', 'DisplayNumberFieldModel', 'shipment_number'),
        orderColumn(uid, 'payments', 'Поступило', 'CargoPaymentTotalFieldModel'),
      ],
      actions: [
        tools.filter,
        tools.search,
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
