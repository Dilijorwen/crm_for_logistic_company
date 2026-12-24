/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Button, Dropdown, type MenuProps } from 'antd';
import {
  ClockCircleOutlined,
  DeleteOutlined,
  DownOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  PlusOutlined,
  RightOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import type { DocumentFolderDto, ProcessDocumentDto } from '../../../entities/process-document';
import { useFolderBack, type FolderGesture } from '../model/useFolderBack';
import { formatSize } from '../model/uploadSelection';
import { DocumentActionsButton, documentEntryMenu } from './DocumentActionsButton';

export const DocumentTreeContext = createContext<FolderGesture | null>(null);

export function DocumentFileIcon({ title }: { title: string }) {
  const extension = title.match(/\.([^./]+)$/)?.[1].toUpperCase() ?? '';
  const label = extension.startsWith('XLS') ? 'XLS' : extension.startsWith('DOC') ? 'DOC' : extension.slice(0, 4);
  const color =
    label === 'PDF'
      ? '#df4848'
      : ['XLS', 'CSV', 'ODS'].includes(label)
        ? '#17895b'
        : ['DOC', 'RTF', 'ODT'].includes(label)
          ? '#3172d8'
          : ['JPG', 'JPEG', 'PNG', 'WEBP', 'GIF'].includes(label)
            ? '#905dc7'
            : '#64748b';
  return (
    <svg aria-hidden="true" className="process-documents-icon" style={{ color }} viewBox="0 0 30 36">
      <path
        d="M5 2h13l9 9v20q0 3-3 3H6q-3 0-3-3V5q0-3 2-3Z"
        fill="currentColor"
        fillOpacity=".09"
        stroke="currentColor"
        strokeOpacity=".62"
        strokeWidth="1.2"
      />
      <path d="M18 2v7q0 2 2 2h7" fill="currentColor" fillOpacity=".25" stroke="currentColor" strokeWidth="1.1" />
      <rect y="16" width="26" height="13" rx="2.5" fill="currentColor" />
      <text
        x="13"
        y="25.3"
        textAnchor="middle"
        fill="#fff"
        fontFamily="Arial,sans-serif"
        fontWeight="700"
        fontSize={label.length > 3 ? 7 : 8.5}
      >
        {label || '•••'}
      </text>
    </svg>
  );
}

function RowMenu({ items, children }: { items: MenuProps['items']; children: React.ReactElement }) {
  return items?.length ? (
    <Dropdown trigger={['contextMenu']} menu={{ items }}>
      {children}
    </Dropdown>
  ) : (
    children
  );
}

function RowActions({
  title,
  items,
  upload,
  undo,
}: {
  title: string;
  items: MenuProps['items'];
  upload?: MenuProps['items'];
  undo?: () => void;
}) {
  if (undo)
    return (
      <Button type="link" size="small" onClick={undo} icon={<UndoOutlined aria-hidden="true" />}>
        Вернуть
      </Button>
    );
  return (
    <span className="process-documents-actions">
      {!!upload?.length && (
        <Dropdown trigger={['click']} menu={{ items: upload }}>
          <Button
            type="text"
            size="small"
            title="Добавить в папку"
            aria-label={'Добавить в папку «' + title + '»'}
            aria-haspopup="menu"
            icon={<PlusOutlined aria-hidden="true" />}
          />
        </Dropdown>
      )}
      {!!items?.length && <DocumentActionsButton menu={{ items }} label={`Действия: ${title}`} />}
    </span>
  );
}

function Change({ removed, count }: { removed?: boolean; count?: number }) {
  return (
    <span className={'process-documents-badge ' + (removed ? 'is-removing' : 'is-draft')}>
      {removed ? <DeleteOutlined aria-hidden="true" /> : <ClockCircleOutlined aria-hidden="true" />}
      {count != null ? (removed ? '−' : '+') + count : removed ? 'К удалению' : 'Черновик'}
    </span>
  );
}

export function DocumentFileRow({
  item,
  items,
  open,
  location,
  draft,
  undo,
}: {
  item: ProcessDocumentDto;
  items: MenuProps['items'];
  open?: () => void;
  location?: { label: string; open: () => void };
  draft?: boolean;
  undo?: () => void;
}) {
  const suffix = item.original_filename?.match(/\.[a-z0-9]{1,10}$/i)?.[0];
  const title = suffix && !item.title.toLowerCase().endsWith(suffix.toLowerCase()) ? item.title + suffix : item.title;
  const date = item.createdAt ? dayjs(item.createdAt).format('DD.MM.YYYY') : '';
  const meta = [item.author, date].filter(Boolean).join(' · ');
  const info = (
    <>
      <DocumentFileIcon title={title} />
      <span className="process-documents-file-info">
        <span className="process-documents-file-title">
          <span className="process-documents-name-text" title={title}>
            {title}
          </span>
          {(draft || undo) && <Change removed={!!undo} />}
        </span>
        <span className="process-documents-meta">
          {item.file_size != null && <span className="process-documents-size">{formatSize(item.file_size)}</span>}
          {meta && <span className="process-documents-compact-owner">{meta}</span>}
        </span>
      </span>
    </>
  );
  return (
    <RowMenu items={undo ? [] : items}>
      <div
        className={'process-documents-row process-documents-file' + (undo ? ' is-removing' : draft ? ' is-draft' : '')}
        onContextMenu={(event) => event.stopPropagation()}
      >
        {open && !undo ? (
          <button type="button" className="process-documents-name" aria-label={title} onClick={open}>
            {info}
          </button>
        ) : (
          <span className="process-documents-name">{info}</span>
        )}
        {location && (
          <Button type="link" className="process-documents-file-location" onClick={location.open}>
            {location.label}
          </Button>
        )}
        {meta && (
          <span className="process-documents-owner process-documents-meta" title={meta}>
            {item.author && <span>{item.author}</span>}
            {date && <time dateTime={item.createdAt ?? undefined}>{date}</time>}
          </span>
        )}
        <RowActions title={title} items={items} undo={undo} />
      </div>
    </RowMenu>
  );
}

type FolderActions = Omit<Extract<Parameters<typeof documentEntryMenu>[0], { kind: 'folder' }>, 'kind' | 'open'>;

export function DocumentFolderRow({
  item,
  index,
  isDropTarget,
  open,
  actions,
  location,
  renderChildren,
  initiallyExpanded,
  changes,
  undo,
}: {
  item: DocumentFolderDto;
  index: number;
  isDropTarget: boolean;
  open?: () => void;
  actions: FolderActions;
  location?: string;
  renderChildren?: () => React.ReactNode;
  initiallyExpanded?: boolean;
  changes?: { drafts: number; removals: number };
  undo?: () => void;
}) {
  const [expanded, setExpanded] = useState(!!initiallyExpanded);
  const shown = !!renderChildren && expanded && !undo;
  const localGesture: FolderGesture = useRef();
  const gesture = useContext(DocumentTreeContext) ?? localGesture;
  const ref = useFolderBack(shown ? () => setExpanded(false) : undefined, gesture);
  useEffect(() => {
    if (initiallyExpanded) {
      setExpanded(true);
      ref.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [initiallyExpanded, ref]);
  function toggle() {
    if (renderChildren) setExpanded((value) => !value);
    else open?.();
  }
  const items = undo ? [] : documentEntryMenu({ kind: 'folder', ...actions, open: toggle, expanded: shown });
  const Arrow = shown ? DownOutlined : RightOutlined;
  const Icon = shown ? FolderOpenOutlined : FolderOutlined;
  return (
    <div ref={ref} className="process-documents-folder">
      <RowMenu items={items}>
        <div
          className={
            'process-documents-row process-documents-folder-head' +
            (isDropTarget ? ' process-documents-row-drop-target' : '') +
            (undo ? ' is-removing' : '')
          }
          data-document-drop-row={index}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            disabled={!!undo}
            className="process-documents-name"
            aria-label={item.title}
            aria-expanded={renderChildren ? shown : undefined}
            onClick={toggle}
          >
            {renderChildren && <Arrow className="process-documents-arrow" aria-hidden="true" />}
            <Icon className="process-documents-folder-icon" aria-hidden="true" />
            <span className="process-documents-name-text" title={item.title}>
              {item.title}
            </span>
            {undo ? (
              <Change removed />
            ) : (
              !shown &&
              changes && (
                <>
                  {!!changes.drafts && <Change count={changes.drafts} />}
                  {!!changes.removals && <Change removed count={changes.removals} />}
                </>
              )
            )}
          </button>
          {location && (
            <Button type="link" className="process-documents-file-location" onClick={toggle}>
              {location}
            </Button>
          )}
          {item.file_size != null && (
            <span className="process-documents-meta process-documents-size">{formatSize(item.file_size)}</span>
          )}
          <RowActions title={item.title} items={items} upload={actions.upload} undo={undo} />
        </div>
      </RowMenu>
      {shown && (
        <div className="process-documents-branch">
          <DocumentTreeContext.Provider value={gesture}>{renderChildren?.()}</DocumentTreeContext.Provider>
        </div>
      )}
    </div>
  );
}
