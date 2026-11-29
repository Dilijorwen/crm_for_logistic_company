/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useEffect, useRef, useState } from 'react';
import { css } from '@emotion/css';
import { App, Tabs, theme } from 'antd';
import type { TableBlockModel } from '@nocobase/client';
import { attachPermitTableClipboard, COPY_CELL, COPY_ROW } from '../lib/permitTableClipboard';

const CATEGORY_FILTER = 'permitDocumentsWorkspaceCategory';
const activeCategories = new WeakMap<TableBlockModel['resource'], string>();
const categories = [
  { key: 'all', label: 'Все документы' },
  { key: 'ordinary', label: 'Обычные' },
  { key: 'rented', label: 'Арендованные' },
  { key: 'voluntary', label: 'Добровольные' },
];

type NativeColumn = {
  key?: React.Key;
  dataIndex?: unknown;
  className?: string;
  children?: NativeColumn[];
};

interface NativeTableProps {
  columns: NativeColumn[];
  dataSource: unknown;
  size?: string;
  virtual?: boolean;
}

function markColumns(columns: NativeColumn[]): NativeColumn[] {
  return columns.map((column) => {
    if (column.children) return { ...column, children: markColumns(column.children) };
    if (!column.dataIndex) return column;
    return { ...column, className: [column.className, COPY_CELL].filter(Boolean).join(' ') };
  });
}

function CategoryTabs({ table }: { table: TableBlockModel }) {
  const { message } = App.useApp();
  const [category, setCategory] = useState(() => activeCategories.get(table.resource) ?? 'all');
  const changing = useRef(false);
  const [loading, setLoading] = useState(false);

  function applyCategory(value: string): void {
    if (value === 'all') table.resource.removeFilterGroup(CATEGORY_FILTER);
    else table.resource.addFilterGroup(CATEGORY_FILTER, { category: { $eq: value } });
    table.setFilterActive(CATEGORY_FILTER, value !== 'all');
  }

  async function changeCategory(value: string): Promise<void> {
    if (changing.current || value === category) return;
    changing.current = true;
    setLoading(true);
    const previousPage = table.resource.getPage();
    applyCategory(value);
    table.resource.setPage(1);
    try {
      await table.resource.refresh();
      activeCategories.set(table.resource, value);
      setCategory(value);
    } catch {
      applyCategory(category);
      table.resource.setPage(previousPage);
      message.error('Не удалось загрузить документы выбранной категории');
    } finally {
      changing.current = false;
      setLoading(false);
    }
  }

  return (
    <Tabs
      aria-label="Категории документов"
      size="small"
      activeKey={category}
      items={categories.map((item) => ({ ...item, disabled: loading }))}
      onChange={changeCategory}
    />
  );
}

function PermitTableSelection({ table }: { table: React.ReactElement<NativeTableProps> }) {
  const { token } = theme.useToken();
  const container = useRef<HTMLDivElement>(null);
  const [feedback, setFeedback] = useState('');
  const { columns, dataSource } = table.props;

  useEffect(() => {
    setFeedback('');
    if (container.current) return attachPermitTableClipboard(container.current, setFeedback);
  }, [columns, dataSource]);

  const copyColumns = React.useMemo(
    () => [
      {
        key: 'lc-permit-row-copy',
        className: COPY_ROW,
        width: 26,
        render: () => (
          <button aria-label="Скопировать всю строку" type="button" title="Скопировать всю строку">
            <span aria-hidden="true">⠿</span>
          </button>
        ),
      },
      ...markColumns(columns),
    ],
    [columns],
  );

  return (
    <>
      <div
        ref={container}
        tabIndex={0}
        role="region"
        aria-label="Таблица с выделением для копирования"
        className={css`
          .${COPY_CELL} {
            user-select: none;
            cursor: cell;
          }
          .${COPY_ROW} {
            text-align: center;
            padding-inline: 2px !important;
          }
          .${COPY_ROW} button {
            border: 0;
            background: transparent;
            color: ${token.colorTextSecondary};
            cursor: pointer;
            padding: 0 3px;
            border-radius: ${token.borderRadiusSM}px;
          }
          .${COPY_ROW} button:hover,
          .${COPY_ROW} button:focus-visible {
            color: ${token.colorPrimary};
            background: ${token.colorPrimaryBg};
          }
          .${COPY_CELL}[data-permit-selected] {
            background: ${token.colorPrimaryBg} !important;
            box-shadow:
              inset var(--permit-left, 0) 0 ${token.colorPrimary},
              inset var(--permit-right, 0) 0 ${token.colorPrimary},
              inset 0 var(--permit-top, 0) ${token.colorPrimary},
              inset 0 var(--permit-bottom, 0) ${token.colorPrimary};
          }
          [data-permit-selected~='left'] {
            --permit-left: 2px;
          }
          [data-permit-selected~='right'] {
            --permit-right: -2px;
          }
          [data-permit-selected~='top'] {
            --permit-top: 2px;
          }
          [data-permit-selected~='bottom'] {
            --permit-bottom: -2px;
          }
        `}
      >
        {React.cloneElement(table, { columns: copyColumns, size: 'small', virtual: false })}
      </div>
      <div role="status" style={{ color: token.colorTextSecondary, paddingBlockStart: 8, fontSize: token.fontSizeSM }}>
        {feedback || 'Выделите мышью строку, столбец или диапазон, чтобы скопировать'}
      </div>
    </>
  );
}

export function decoratePermitTable(element: React.ReactElement, table: TableBlockModel): React.ReactElement {
  if (element.type !== React.Fragment || !React.isValidElement<{ children: React.ReactNode }>(element)) return element;
  const content = React.Children.toArray(element.props.children);
  const tableIndex = content.findIndex(
    (part) => React.isValidElement<Partial<NativeTableProps>>(part) && Array.isArray(part.props.columns),
  );
  if (tableIndex < 0) return element;
  const nativeTable = content[tableIndex] as React.ReactElement<NativeTableProps>;
  return (
    <>
      {content.slice(0, tableIndex)}
      {table.collection.name === 'permit_documents' && <CategoryTabs table={table} />}
      <PermitTableSelection table={nativeTable} />
      {content.slice(tableIndex + 1)}
    </>
  );
}
