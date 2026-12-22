/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { TableColumnModel, type TableBlockModel } from '@nocobase/client';
import { fixedGroup, type PersonalizableColumn, type TablePersonalization } from '../../../../shared/contracts';
import { applyColumnLayout } from '../lib/columnLayout';
import {
  collectionColumns,
  selectedCollectionColumns,
  type PersonalCollectionColumns,
} from './PersonalCollectionColumns';
import type { createColumnDrag } from './columnDrag';

export function projectTableColumns(
  table: TableBlockModel,
  data: TablePersonalization | null,
  personalColumns: PersonalCollectionColumns,
  withColumnDrag: ReturnType<typeof createColumnDrag>,
): ReturnType<TableBlockModel['getColumns']> {
  const settings = data?.settings ?? null;
  const allowed = new Set(data?.columns.map((column) => column.uid));
  const columns = table
    .mapSubModels('columns', (column) => {
      const props = column.getColumnProps();
      const isFieldColumn = column instanceof TableColumnModel && column.use === 'TableColumnModel';
      return props
        ? {
            uid: column.uid,
            props: isFieldColumn
              ? {
                  ...props,
                  key: props.key ?? column.uid,
                  ...(column.hidden || column.forbidden ? { hidden: true } : {}),
                }
              : props,
            canPersonalize:
              isFieldColumn &&
              !column.hidden &&
              !column.forbidden &&
              !(table.parent?.use === 'LogisticsWorkspaceTableBlockModel' && column.fieldPath === 'shipment_number'),
          }
        : null;
    })
    .filter((column): column is NonNullable<typeof column> => !!column);
  const additional = selectedCollectionColumns(table, data).flatMap((column) => {
    const model = personalColumns.get(column.uid);
    if (!model) return [];
    const props = model.getColumnProps();
    return props
      ? [
          {
            uid: column.uid,
            canPersonalize: true,
            props: { ...props, key: column.uid, hidden: Boolean(model.hidden || model.forbidden) },
          },
        ]
      : [];
  });
  // The workspace wrapper renders these cells. They have no field to fetch from this collection.
  const projections = (data?.columns ?? [])
    .filter((column) => column.source === 'projection')
    .map((column) => ({
      uid: column.uid,
      canPersonalize: true,
      props: { key: column.uid, title: column.title },
    }));
  const rendered = applyColumnLayout([...columns, ...additional, ...projections], settings).map((column, index) =>
    data && column.canPersonalize && allowed.has(column.uid)
      ? withColumnDrag(data, column.uid, column.props, index)
      : column.props,
  );
  return [
    ...rendered.filter((column) => fixedGroup(column.fixed) !== 'right'),
    { key: 'empty' },
    ...rendered.filter((column) => fixedGroup(column.fixed) === 'right'),
  ];
}

export function personalizationChoices(table: TableBlockModel, data: TablePersonalization): PersonalizableColumn[] {
  const available = new Map(data.columns.map((column) => [column.uid, column]));
  const configured = table
    .mapSubModels('columns', (column) => {
      const saved = available.get(column.uid);
      if (!saved || column.forbidden || !column.getColumnProps()) return null;
      return {
        ...saved,
        title: typeof column.props.title === 'string' ? column.props.title : saved.title,
        fixed: fixedGroup(column.props.fixed),
      };
    })
    .filter((column): column is PersonalizableColumn => !!column);
  const additional = collectionColumns(table, data).map((column) => ({
    ...column,
    title: table.collection.getField(column.fieldPath)?.title || column.title,
  }));
  return [...configured, ...additional, ...data.columns.filter((column) => column.source === 'projection')];
}
