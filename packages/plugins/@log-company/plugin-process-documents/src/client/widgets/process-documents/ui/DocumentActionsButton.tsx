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
  DownloadOutlined,
  EllipsisOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  LockOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { Button, Dropdown } from 'antd';
import type { MenuProps } from 'antd';
import type { DocumentUploadTarget } from '../model/uploadSelection';
import type { UploadPicker } from './DocumentUploadPicker';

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

export function companyActionsMenu(download: () => void, edit?: () => void): MenuProps {
  const items: NonNullable<MenuProps['items']> = [downloadAction(download)];
  if (edit)
    items.push({ key: 'access', label: 'Права папки', icon: <LockOutlined aria-hidden="true" />, onClick: edit });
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

export function DocumentActionsButton({ menu, label }: { menu: MenuProps; label: string }) {
  return (
    <Dropdown menu={menu} trigger={['click']}>
      <Button size="small" type="text" aria-label={label} aria-haspopup="menu" icon={<EllipsisOutlined />} />
    </Dropdown>
  );
}
