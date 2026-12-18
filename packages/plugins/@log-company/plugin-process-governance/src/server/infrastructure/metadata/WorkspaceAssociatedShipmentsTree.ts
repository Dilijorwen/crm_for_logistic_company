/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { WORKSPACE_SHIPMENT_VIEW_UID } from '../../../shared/workspace';
import { assignWorkspaceParents, workspaceColumn, type WorkspaceFlowTree } from './LogisticsWorkspaceNativeModels';

export const shipmentReferenceTitles: Record<string, string> = {
  chinese_client: 'Китайские клиенты',
  company: 'Импортёр',
  contract_record: 'Контракт',
  customs_warehouse: 'СВХ',
};

function referenceColumn(uid: string, path: string) {
  const title = shipmentReferenceTitles[path];
  const column = workspaceColumn(uid, 'shipments', path);
  const display = column.subModels?.field as WorkspaceFlowTree;
  display.props = { titleField: 'name' };
  column.stepParams = {
    ...column.stepParams,
    tableColumnSettings: { model: { use: 'DisplayTextFieldModel' }, title: { title }, fieldNames: { label: 'name' } },
  };
  column.props = { title, width: 140 };
  return column;
}

export const registryNumberTitle = '№ в реестре';

const COLUMNS = [
  ['shipment_number', 'Карточка ДТ'],
  ['status', 'Статус'],
  ['chinese_client', shipmentReferenceTitles['chinese_client']],
  ['invoice_number', 'Инвойс'],
  ['application_number', 'ЗВ'],
  ['declaration_number', 'ДТ'],
  ['customs_scheme', 'Схема'],
  ['ntm_certificate_goods', 'СС/ДС'],
  ['ntm_skk_goods', 'СКК'],
] as const;

function columns(prefix: string, popup: boolean): WorkspaceFlowTree[] {
  return COLUMNS.map(([field, title], index) => {
    const column = workspaceColumn(`${prefix}${index}`, 'shipments', field, popup && field === 'shipment_number');
    if (shipmentReferenceTitles[field]) return referenceColumn(column.uid, field);
    column.props = { title, width: field === 'declaration_number' ? 220 : 140 };
    if (!popup && field === 'shipment_number') {
      column.props.title = registryNumberTitle;
      const settings = column.stepParams?.tableColumnSettings as Record<string, unknown>;
      column.stepParams = {
        ...column.stepParams,
        tableColumnSettings: { ...settings, title: { title: registryNumberTitle } },
      };
    }
    if (popup && field === 'shipment_number') {
      const value = column.subModels?.field as WorkspaceFlowTree;
      value.stepParams = {
        displayFieldSettings: { clickToOpen: { clickToOpen: true } },
        popupSettings: {
          openView: {
            uid: WORKSPACE_SHIPMENT_VIEW_UID,
            dataSourceKey: 'main',
            collectionName: 'shipments',
            mode: 'embed',
            navigation: false,
          },
        },
      };
    }
    return column;
  });
}

/** The native record picker can run before the new run has an ID. */
export function workspaceUnifiedShipmentPicker(uid: string): WorkspaceFlowTree {
  const tableUid = `${uid}pickertable`;
  const referenceColumns = ['company', 'contract_record', 'customs_warehouse'].map((path, index) =>
    referenceColumn(`${tableUid}ref${index}`, path),
  );
  const grid: WorkspaceFlowTree = {
    uid: `${uid}picker`,
    use: 'BlockGridModel',
    parentId: uid,
    subKey: 'grid-block',
    subType: 'object',
    async: true,
    subModels: {
      items: [
        {
          uid: tableUid,
          use: 'TableSelectModel',
          props: { personalizeColumns: true },
          stepParams: {
            resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'shipments' } },
            tableSettings: { tableDensity: { size: 'small' } },
          },
          subModels: {
            columns: [...columns(`${tableUid}col`, false), ...referenceColumns],
            actions: [
              {
                uid: `${tableUid}search`,
                use: 'CollectionSearchActionModel',
                props: {
                  searchPlaceholder: 'Поиск по всем данным',
                  searchableFieldNames: [
                    'shipment_number',
                    'invoice_number',
                    'application_number',
                    'declaration_number',
                    'chinese_client',
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  };
  assignWorkspaceParents(grid);
  return grid;
}

export function workspaceAssociatedShipmentsTree(): WorkspaceFlowTree {
  const tree: WorkspaceFlowTree = {
    uid: 'lcwsrunshipments',
    use: 'TableBlockModel',
    parentId: 'lcwsshipmentlistgrid',
    subKey: 'items',
    subType: 'array',
    stepParams: {
      resourceSettings: {
        init: {
          dataSourceKey: 'main',
          collectionName: 'shipments',
          associationName: 'transport_runs.shipments',
          sourceId: '{{ctx.view.inputArgs.workspaceRunId}}',
        },
      },
      tableSettings: { tableDensity: { size: 'small' }, showRowNumbers: { showIndex: false } },
    },
    subModels: {
      columns: [
        ...columns('lcwsrscol', true),
        {
          uid: 'lcwsrsactions',
          use: 'TableActionsColumnModel',
          props: { width: 56, title: '', fixed: 'right' },
          subModels: {
            actions: [
              {
                uid: 'lcwsdetach',
                use: 'LogisticsWorkspaceDisassociateActionModel',
                props: { title: 'Отвязать' },
                stepParams: { buttonSettings: { general: { title: 'Отвязать' } } },
              },
            ],
          },
        },
      ],
      actions: [
        {
          uid: 'lcwsrssearch',
          use: 'CollectionSearchActionModel',
          props: {
            searchPlaceholder: 'Поиск по всем данным',
            searchableFieldNames: [
              'shipment_number',
              'invoice_number',
              'application_number',
              'declaration_number',
              'chinese_client',
            ],
          },
        },
        {
          uid: 'lcwsrsnew',
          use: 'LogisticsWorkspaceShipmentAddActionModel',
          props: { title: 'Добавить карточку ДТ', type: 'primary' },
          stepParams: {
            buttonSettings: { general: { title: 'Добавить карточку ДТ', type: 'primary', icon: 'PlusOutlined' } },
            popupSettings: {
              openView: {
                uid: 'lcwsnewshipment',
                collectionName: 'shipments',
                associationName: null,
                sourceId: null,
                navigation: false,
                mode: 'dialog',
                size: 'large',
              },
            },
          },
          subModels: {
            associate: {
              uid: 'lcwsrsassociate',
              use: 'LogisticsWorkspaceAssociateActionModel',
              stepParams: { associateSettings: { openSelector: { mode: 'dialog', size: 'large' } } },
              subModels: {
                'associate-selector-grid': {
                  uid: 'lcwsrsassoselectgrid',
                  use: 'BlockGridModel',
                  async: true,
                  subModels: {
                    items: [
                      {
                        uid: 'lcwsrsassoselecttable',
                        use: 'TableSelectModel',
                        props: { personalizeColumns: true },
                        stepParams: {
                          resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'shipments' } },
                          tableSettings: { tableDensity: { size: 'small' } },
                        },
                        subModels: {
                          columns: columns('lcwsrsassocol', false),
                          actions: [
                            {
                              uid: 'lcwsrsassosearch',
                              use: 'CollectionSearchActionModel',
                              props: {
                                searchPlaceholder: 'Поиск по всем данным',
                                searchableFieldNames: [
                                  'shipment_number',
                                  'invoice_number',
                                  'application_number',
                                  'declaration_number',
                                  'chinese_client',
                                ],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        },
        {
          uid: 'lcwsrsdelete',
          use: 'LogisticsWorkspaceBulkDeleteActionModel',
          props: { title: 'Удалить', danger: true, icon: 'DeleteOutlined' },
        },
      ],
    },
  };
  assignWorkspaceParents(tree);
  return tree;
}
