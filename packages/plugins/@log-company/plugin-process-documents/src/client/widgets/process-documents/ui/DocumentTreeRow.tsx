/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { FileContextMenu as RowMenu, FileItem } from '@log-company/plugin-communication-ui/client';
import { Button, type MenuProps } from 'antd';
import {
  ClockCircleOutlined,
  DeleteOutlined,
  DownOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  RightOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import type { DocumentFolderDto, ProcessDocumentDto } from '../../../entities/process-document';
import { useFolderBack, type FolderGesture } from '../model/useFolderBack';
import { DocumentActionsButton, documentEntryMenu } from './DocumentActionsButton';
import { DocumentMetadata } from './DocumentColumns';

export const DocumentTreeContext = createContext<{ gesture: FolderGesture; depth: number } | null>(null);

function RowActions({ title, items, undo }: { title: string; items: MenuProps['items']; undo?: () => void }) {
  if (undo)
    return (
      <Button
        className="process-documents-restore"
        type="link"
        size="small"
        onClick={undo}
        icon={<UndoOutlined aria-hidden="true" />}
      >
        Вернуть
      </Button>
    );
  return (
    <span className="process-documents-actions">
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
  return (
    <RowMenu items={undo ? [] : items}>
      <div
        className={'process-documents-row process-documents-file' + (undo ? ' is-removing' : draft ? ' is-draft' : '')}
        onContextMenu={(event) => event.stopPropagation()}
      >
        <FileItem
          title={title}
          onOpen={undo ? undefined : open}
          className="process-documents-name"
          titleClassName="process-documents-name-text"
          iconClassName="process-documents-icon"
        >
          {(draft || undo) && <Change removed={!!undo} />}
        </FileItem>
        {location && (
          <Button type="link" className="process-documents-file-location" onClick={location.open}>
            {location.label}
          </Button>
        )}
        <DocumentMetadata item={item} />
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
  const tree = useContext(DocumentTreeContext);
  const gesture = tree?.gesture ?? localGesture;
  const depth = (tree?.depth ?? 0) + 1;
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
          <DocumentMetadata item={item} />
          <RowActions title={item.title} items={items} undo={undo} />
        </div>
      </RowMenu>
      {shown && (
        <div className="process-documents-branch" style={{ '--documents-depth': depth } as React.CSSProperties}>
          <DocumentTreeContext.Provider value={{ gesture, depth }}>{renderChildren?.()}</DocumentTreeContext.Provider>
        </div>
      )}
    </div>
  );
}
