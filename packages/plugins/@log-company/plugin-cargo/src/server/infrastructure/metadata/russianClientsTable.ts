/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { cargoTableTools } from './cargoTableTools';

const resource = { dataSourceKey: 'main', collectionName: 'russian_clients' };
const selectedClient = { ...resource, filterByTk: '{{ctx.view.inputArgs.filterByTk}}' };
const prefix = 'lccargoclients';
const editableFields = ['name', 'contact_info', 'comment', 'is_active'] as const;
type ClientField = (typeof editableFields)[number] | 'cargo_orders';

export interface ClientDirectoryModel {
  uid: string;
  use: string;
  props?: Record<string, unknown>;
  stepParams?: Record<string, unknown>;
  subModels?: Record<string, ClientDirectoryModel | ClientDirectoryModel[]>;
}

function fieldSettings(fieldPath: ClientField) {
  return { init: { ...resource, fieldPath } };
}

function displayModel(name: ClientField) {
  if (name === 'is_active') return 'DisplayCheckboxFieldModel';
  if (name === 'cargo_orders') return 'DisplayNumberFieldModel';
  return 'DisplayTextFieldModel';
}

function popup(id: string, title: string, block: ClientDirectoryModel) {
  return {
    page: {
      uid: id + 'page',
      use: 'ChildPageModel',
      stepParams: { pageSettings: { general: { displayTitle: false, enableTabs: true } } },
      subModels: {
        tabs: [
          {
            uid: id + 'tab',
            use: 'ChildPageTabModel',
            stepParams: { pageTabSettings: { tab: { title } } },
            subModels: { grid: { uid: id + 'grid', use: 'BlockGridModel', subModels: { items: [block] } } },
          },
        ],
      },
    },
  };
}

function clientForm(edit: boolean) {
  const id = prefix + (edit ? 'editform' : 'form');
  return {
    uid: id,
    use: edit ? 'EditFormModel' : 'CreateFormModel',
    stepParams: { resourceSettings: { init: edit ? selectedClient : resource } },
    subModels: {
      grid: {
        uid: id + 'grid',
        use: 'FormGridModel',
        subModels: {
          items: editableFields.map((name) => {
            const fieldId = id + name;
            const input = {
              name: 'InputFieldModel',
              contact_info: 'InputFieldModel',
              comment: 'TextareaFieldModel',
              is_active: 'CheckboxFieldModel',
            }[name];
            return {
              uid: fieldId,
              use: 'FormItemModel',
              stepParams: { fieldSettings: fieldSettings(name) },
              subModels: {
                field: { uid: !edit && name === 'name' ? prefix + 'input' : fieldId + 'input', use: input },
              },
            };
          }),
        },
      },
      actions: [
        {
          uid: prefix + (edit ? 'editsave' : 'save'),
          use: 'FormSubmitActionModel',
          stepParams: {
            buttonSettings: { general: { title: edit ? 'Сохранить' : 'Создать', type: 'primary' } },
            submitSettings: {
              afterSuccess: {
                successMessage: edit ? 'Изменения сохранены' : 'Клиент добавлен',
                actionAfterSuccess: 'previous',
              },
            },
          },
        },
      ],
    },
  };
}

function displayField(name: ClientField, id: string) {
  return {
    uid: id,
    use: displayModel(name),
    ...(name === 'cargo_orders' && {
      stepParams: {
        popupSettings: {
          openView: {
            dataSourceKey: 'main',
            collectionName: 'cargo_orders',
            associationName: 'russian_clients.cargo_orders',
          },
        },
      },
    }),
  };
}

function clientDetails() {
  const id = prefix + 'details';
  const edit = prefix + 'edit';
  return {
    uid: id,
    use: 'DetailsBlockModel',
    stepParams: { resourceSettings: { init: selectedClient } },
    subModels: {
      grid: {
        uid: id + 'grid',
        use: 'DetailsGridModel',
        subModels: {
          items: ([...editableFields, 'cargo_orders'] as const).map((name) => ({
            uid: id + name,
            use: 'DetailsItemModel',
            stepParams: {
              fieldSettings: fieldSettings(name),
              detailItemSettings: { model: { use: displayModel(name) } },
            },
            subModels: { field: displayField(name, id + name + 'value') },
          })),
        },
      },
      actions: [
        {
          uid: edit,
          use: 'EditActionModel',
          stepParams: {
            popupSettings: {
              openView: { ...resource, mode: 'dialog', size: 'small', uid: edit, filterByTk: '{{ ctx.record.id }}' },
            },
          },
          subModels: popup(edit, 'Редактировать', clientForm(true)),
        },
      ],
    },
  };
}

const createId = prefix + 'create';
const createButton = { title: 'Добавить новый', type: 'primary', icon: 'PlusOutlined' };
const tools = cargoTableTools(prefix);
const columns = ['name', 'contact_info', 'is_active', 'cargo_orders'] as const;

export const russianClientsTable: ClientDirectoryModel = {
  uid: prefix + 'table',
  use: 'TableBlockModel',
  stepParams: { resourceSettings: { init: resource } },
  subModels: {
    columns: columns.map((name) => {
      const id = prefix + name;
      const field = displayField(name, id + 'value');
      return {
        uid: id,
        use: 'TableColumnModel',
        stepParams: {
          fieldSettings: fieldSettings(name),
          tableColumnSettings: {
            model: { use: displayModel(name) },
            ...(name === 'name' && { quickEdit: { editable: false }, sorter: { sorter: true }, width: { width: 200 } }),
            ...(name === 'is_active' && { quickEdit: { editable: true }, width: { width: 100 } }),
          },
        },
        subModels: {
          field:
            name === 'name'
              ? {
                  ...field,
                  stepParams: {
                    popupSettings: { openView: { ...resource, mode: 'dialog', size: 'medium', uid: field.uid } },
                    displayFieldSettings: { clickToOpen: { clickToOpen: true } },
                    textCopySettings: { displayCopyButton: { displayCopyButton: true } },
                  },
                  subModels: popup(field.uid, 'Подробности', clientDetails()),
                }
              : field,
        },
      };
    }),
    actions: [
      tools.filter,
      tools.search,
      {
        uid: createId,
        use: 'AddNewActionModel',
        props: createButton,
        stepParams: {
          buttonSettings: { general: createButton },
          popupSettings: { openView: { ...resource, mode: 'drawer', size: 'medium', uid: createId } },
        },
        subModels: popup(createId, 'Новый клиент', clientForm(false)),
      },
      tools.remove,
    ],
  },
};
