/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import {
  DeleteOutlined,
  EditOutlined,
  FileOutlined,
  FolderOutlined,
  DownloadOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  LockOutlined,
  ShareAltOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { Button } from 'antd';
import type { MenuProps } from 'antd';
import type { DocumentUploadTarget } from '../model/uploadSelection';
import type { UploadPicker } from './DocumentUploadPicker';

export function shareAction(onClick: () => void) {
  return { key: 'share', label: 'Переслать', icon: <ShareAltOutlined aria-hidden="true" />, onClick };
}

export function downloadAction(onClick: () => void) {
  return { key: 'download', label: 'Скачать', icon: <DownloadOutlined aria-hidden="true" />, onClick };
}

export function CompanyDownloadButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <Button
      type="text"
      size="small"
      title="Скачать документы компании"
      aria-label={'Скачать документы компании ' + title}
      icon={<DownloadOutlined aria-hidden="true" />}
      onClick={onClick}
    />
  );
}

function folderAccessAction(onClick: () => void) {
  return { key: 'access', label: 'Права папки', icon: <LockOutlined aria-hidden="true" />, onClick };
}

type EntryActions = {
  download?: () => void;
  rename?: () => void;
  remove?: () => void;
  deleteDisabled?: boolean;
} & (
  | { kind: 'file'; share?: () => void; preview?: () => void; location?: () => void }
  | { kind: 'folder'; expanded?: boolean; open: () => void; upload?: MenuProps['items']; editAccess?: () => void }
);

export function documentEntryMenu(actions: EntryActions): NonNullable<MenuProps['items']> {
  const items: NonNullable<MenuProps['items']> = [];
  if (actions.kind === 'folder') {
    items.push({
      key: 'open',
      label: actions.expanded ? 'Свернуть' : 'Открыть',
      icon: <FolderOutlined aria-hidden="true" />,
      onClick: actions.open,
    });
  } else {
    if (actions.preview)
      items.push({
        key: 'preview',
        label: 'Открыть',
        icon: <FileOutlined aria-hidden="true" />,
        onClick: actions.preview,
      });
    if (actions.share) items.push(shareAction(actions.share));
    if (actions.location)
      items.push({
        key: 'location',
        label: 'Перейти в папку',
        icon: <FolderOutlined aria-hidden="true" />,
        onClick: actions.location,
      });
  }
  if (actions.download) items.push(downloadAction(actions.download));
  if (actions.kind === 'folder' && actions.upload) items.push(...actions.upload);
  if (actions.rename)
    items.push({
      key: 'rename',
      label: 'Переименовать',
      icon: <EditOutlined aria-hidden="true" />,
      onClick: actions.rename,
    });
  if (actions.kind === 'folder' && actions.editAccess) items.push(folderAccessAction(actions.editAccess));
  if (actions.remove)
    items.push({
      key: 'delete',
      label: 'Удалить',
      danger: true,
      disabled: actions.deleteDisabled,
      title:
        actions.kind === 'folder' && actions.deleteDisabled
          ? 'Сначала сохраните форму или уберите связанные с папкой черновики.'
          : undefined,
      icon: <DeleteOutlined aria-hidden="true" />,
      onClick: actions.remove,
    });
  return items;
}

export function companyActionsMenu(download: () => void, edit?: () => void): MenuProps {
  const items: NonNullable<MenuProps['items']> = [downloadAction(download)];
  if (edit) items.push(folderAccessAction(edit));
  return { items };
}

export function uploadMenu(
  picker: React.RefObject<UploadPicker>,
  target: DocumentUploadTarget,
  toolbar = false,
): NonNullable<MenuProps['items']> {
  const items: NonNullable<MenuProps['items']> = [
    {
      key: 'files',
      icon: <UploadOutlined aria-hidden="true" />,
      label: toolbar ? 'Файлы' : 'Загрузить файлы',
      onClick: () => picker.current?.choose(target, 'files'),
    },
    {
      key: 'folder',
      icon: <FolderOpenOutlined aria-hidden="true" />,
      label: toolbar ? 'Папку целиком' : 'Загрузить папку',
      onClick: () => picker.current?.choose(target, 'folder'),
    },
  ];
  if (!toolbar && target.createFolder)
    items.push({
      key: 'create',
      icon: <FolderAddOutlined aria-hidden="true" />,
      label: 'Создать папку',
      onClick: target.createFolder,
    });
  return items;
}

export { FileActionsButton as DocumentActionsButton } from '@log-company/plugin-communication-ui/client';
