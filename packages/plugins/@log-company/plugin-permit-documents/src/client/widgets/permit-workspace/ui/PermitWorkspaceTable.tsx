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
import { getWorkspaceSection, setWorkspaceSection, workspaceSections } from '../model/workspaceSection';
import { PermitWorkspaceActions } from './PermitWorkspaceActions';

type NativeColumn = {
  key?: React.Key;
  dataIndex?: unknown;
  className?: string;
  title?: string;
  width?: number;
  children?: NativeColumn[];
  render?: (_value: unknown, record: React.ComponentProps<typeof PermitWorkspaceActions>['record']) => React.ReactNode;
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

function PermitWorkspaceSections({
  table,
  nativeTable,
}: {
  table: TableBlockModel;
  nativeTable: React.ReactElement<NativeTableProps>;
}) {
  const { message } = App.useApp();
  const [section, setSection] = useState(() => getWorkspaceSection(table));
  const changing = useRef(false);
  const [loading, setLoading] = useState(false);

  async function changeSection(value: string): Promise<void> {
    const next = workspaceSections.find(({ key }) => key === value)?.key;
    if (!next || changing.current || next === section) return;
    changing.current = true;
    setLoading(true);
    const previousPage = table.resource.getPage();
    setWorkspaceSection(table, next);
    table.resource.setPage(1);
    try {
      await table.resource.refresh();
      table.resource.setSelectedRows([]);
      setSection(next);
    } catch {
      setWorkspaceSection(table, section);
      table.resource.setPage(previousPage);
      message.error('Не удалось загрузить документы выбранной вкладки');
    } finally {
      changing.current = false;
      setLoading(false);
    }
  }

  const actionsColumn = React.useMemo<NativeColumn>(
    () => ({
      key: 'lc-permit-workspace-actions',
      title: 'Действия',
      width: 144,
      render: (_value, record) => <PermitWorkspaceActions table={table} section={section} record={record} />,
    }),
    [table, section],
  );

  return (
    <>
      <Tabs
        aria-label="Разделы разрешительных документов"
        size="small"
        activeKey={section}
        items={workspaceSections.map((item) => ({ ...item, disabled: loading }))}
        onChange={changeSection}
      />
      <PermitTableSelection table={nativeTable} actionsColumn={actionsColumn} />
    </>
  );
}

function PermitTableSelection({
  table,
  actionsColumn,
}: {
  table: React.ReactElement<NativeTableProps>;
  actionsColumn?: NativeColumn;
}) {
  const { token } = theme.useToken();
  const container = useRef<HTMLDivElement>(null);
  const { columns, dataSource } = table.props;

  useEffect(() => {
    if (container.current) return attachPermitTableClipboard(container.current);
  }, [columns, dataSource]);

  const copyColumns = React.useMemo(
    () => [
      {
        key: 'lc-permit-row-copy',
        className: COPY_ROW,
        width: 26,
        render: () => (
          <button aria-label="Скопировать всю строку" type="button">
            <span aria-hidden="true">⠿</span>
          </button>
        ),
      },
      ...markColumns(columns),
      ...(actionsColumn ? [actionsColumn] : []),
    ],
    [columns, actionsColumn],
  );

  return (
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
      {table.collection.name === 'permit_documents' ? (
        <PermitWorkspaceSections table={table} nativeTable={nativeTable} />
      ) : (
        <PermitTableSelection table={nativeTable} />
      )}
      {content.slice(tableIndex + 1)}
    </>
  );
}
