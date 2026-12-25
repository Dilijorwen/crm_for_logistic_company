/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { createContext, useContext } from 'react';
import { ArrowDownOutlined, ArrowUpOutlined, CheckOutlined, DownOutlined } from '@ant-design/icons';
import { Dropdown, type MenuProps } from 'antd';
import dayjs from 'dayjs';
import type { DocumentFolderDto } from '../../../entities/process-document';
import { defaultDocumentColumns, type DocumentColumn, type DocumentColumns } from '../model/documentColumns';
import { formatSize } from '../model/uploadSelection';

export const DocumentColumnContext = createContext<DocumentColumns>(defaultDocumentColumns);

const labels = {
  updatedAt: 'Дата изменения',
  createdAt: 'Дата создания',
  author: 'Кто создал',
  updatedByName: 'Кто изменил',
};

export function DocumentColumnHeader({ change }: { change: (next: DocumentColumns) => void }) {
  const columns = useContext(DocumentColumnContext);
  const { sort } = columns;

  function sortIcon(column: DocumentColumn) {
    if (sort?.column !== column) return null;
    return sort.descending ? <ArrowDownOutlined aria-hidden="true" /> : <ArrowUpOutlined aria-hidden="true" />;
  }

  function sortable(column: 'title' | 'size', label: string) {
    const current = sort?.column === column ? sort : undefined;
    const next = current?.descending ? undefined : { column, descending: !!current };
    return (
      <button
        type="button"
        className={'process-documents-column-' + column}
        title={next ? (next.descending ? 'По убыванию' : 'По возрастанию') : 'Сбросить сортировку'}
        onClick={() => change({ ...columns, sort: next })}
      >
        {label}
        {sortIcon(column)}
      </button>
    );
  }

  function selector(column: 'date' | 'person') {
    const isDate = column === 'date';
    const current = columns[column];
    const fields = isDate ? (['createdAt', 'updatedAt'] as const) : (['author', 'updatedByName'] as const);
    const items: MenuProps['items'] = [
      ...fields.map((field) => ({
        key: field,
        label: labels[field],
        icon: field === current ? <CheckOutlined aria-hidden="true" /> : undefined,
        onClick: () => change({ ...columns, [column]: field }),
      })),
      { type: 'divider' },
      {
        key: 'asc',
        label: isDate ? 'Сначала старые' : 'От А до Я',
        icon: <ArrowUpOutlined aria-hidden="true" />,
        onClick: () => change({ ...columns, sort: { column, descending: false } }),
      },
      {
        key: 'desc',
        label: isDate ? 'Сначала новые' : 'От Я до А',
        icon: <ArrowDownOutlined aria-hidden="true" />,
        onClick: () => change({ ...columns, sort: { column, descending: true } }),
      },
    ];
    if (sort?.column === column) {
      items.push({
        key: 'reset',
        label: 'Сбросить сортировку',
        onClick: () => change({ ...columns, sort: undefined }),
      });
    }
    return (
      <Dropdown menu={{ items, selectedKeys: [current] }} trigger={['click']}>
        <button
          type="button"
          className={'process-documents-column-' + column}
          aria-haspopup="menu"
          aria-label={labels[current]}
        >
          <span>{labels[current]}</span>
          <span className="process-documents-short-label">
            {isDate ? (current === 'createdAt' ? 'Создано' : 'Изменено') : current === 'author' ? 'Автор' : 'Редактор'}
          </span>
          {sortIcon(column) ?? <DownOutlined aria-hidden="true" />}
        </button>
      </Dropdown>
    );
  }

  return (
    <div role="group" aria-label="Столбцы документов" className="process-documents-columns">
      {sortable('title', 'Имя')}
      {selector('date')}
      {sortable('size', 'Размер')}
      {selector('person')}
    </div>
  );
}

export function DocumentMetadata({ item }: { item: DocumentFolderDto }) {
  const columns = useContext(DocumentColumnContext);
  const date = item[columns.date];
  const time = date && dayjs(date);
  const name = item[columns.person]?.trim() || '—';
  return (
    <>
      <span className="process-documents-meta process-documents-date">
        {time && time.isValid() ? <time dateTime={date}>{time.format('DD.MM.YYYY HH:mm')}</time> : '—'}
      </span>
      <span className="process-documents-meta process-documents-size">
        {item.file_size != null ? formatSize(item.file_size) : '—'}
      </span>
      <span className="process-documents-meta process-documents-owner" title={name}>
        {name}
      </span>
    </>
  );
}
