/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export function cargoTableTools(prefix: string, searchableFieldNames?: string[]) {
  const filter = {
    position: 'left',
    iconOnly: true,
    icon: 'FilterOutlined',
    title: 'Фильтр',
    tooltip: 'Фильтр',
    'aria-label': 'Фильтр',
  };
  const remove = {
    danger: true,
    iconOnly: true,
    icon: 'DeleteOutlined',
    title: 'Удалить',
    tooltip: 'Удалить',
    'aria-label': 'Удалить',
  };
  return {
    filter: { uid: prefix + 'filter', use: 'FilterActionModel', props: filter },
    search: {
      uid: prefix + 'search',
      use: 'CollectionSearchActionModel',
      props: { searchPlaceholder: 'Поиск по всем данным', ...(searchableFieldNames && { searchableFieldNames }) },
    },
    remove: {
      uid: prefix + 'delete',
      use: 'BulkDeleteActionModel',
      props: remove,
      stepParams: { buttonSettings: { general: remove } },
    },
  };
}
