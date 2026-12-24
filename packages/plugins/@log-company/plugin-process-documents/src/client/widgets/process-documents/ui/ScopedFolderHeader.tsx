/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useContext } from 'react';
import { createPortal } from 'react-dom';
import { LockOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { DocumentFolderDto as FolderItem } from '../../../entities/process-document';
import type { ScopedFolderNavigation } from '../model/useScopedFolderNavigation';
import type { ScopedFolderUploads } from '../model/useScopedFolderUploads';
import { CatalogUploadButton, DocumentUploadButton } from './DocumentBrowser';
import { DocumentCatalogContext } from './DocumentCatalogContext';
import type { UploadPicker } from './DocumentUploadPicker';

export function ScopedFolderHeader({
  navigation,
  refresh,
  showRefresh,
  folderActionsInMenu,
  uploads,
  uploadPicker,
  renameFolder,
  editAccess,
}: {
  navigation: ScopedFolderNavigation;
  refresh: () => void;
  showRefresh: boolean;
  folderActionsInMenu: boolean;
  uploads: ScopedFolderUploads;
  uploadPicker: React.RefObject<UploadPicker>;
  renameFolder?: (folder: FolderItem) => void;
  editAccess?: (folder: FolderItem) => void;
}) {
  const catalog = useContext(DocumentCatalogContext);
  const compact = !!catalog;
  const { showUpload, showDeniedUpload, canUpload, currentTarget, busy, destinationKey } = uploads;
  const { listing, isManagedFolder } = navigation;
  const { loading, currentFolder, breadcrumbs } = listing;
  const showFolderToolbar = !compact && !folderActionsInMenu;
  const hasToolbar = compact
    ? canUpload || showDeniedUpload
    : showRefresh || showUpload || (showFolderToolbar && currentFolder && (editAccess || renameFolder));
  const toolbar = hasToolbar && (
    <div
      className="process-documents-toolbar"
      style={
        catalog?.toolbarTarget
          ? { display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }
          : undefined
      }
    >
      {canUpload && currentTarget && compact ? (
        <CatalogUploadButton key={destinationKey} picker={uploadPicker} busy={busy} target={currentTarget} />
      ) : (
        currentTarget &&
        (canUpload || showDeniedUpload) && (
          <DocumentUploadButton
            key={destinationKey}
            busy={busy}
            disabled={!canUpload}
            destination={currentFolder?.title}
            upload={currentTarget.upload}
            createFolder={canUpload ? currentTarget.createFolder : undefined}
          />
        )
      )}
      {showFolderToolbar &&
        renameFolder &&
        currentFolder &&
        currentFolder.canRename !== false &&
        !isManagedFolder(currentFolder, breadcrumbs.slice(0, -1)) && (
          <Button onClick={() => renameFolder(currentFolder)}>Переименовать папку</Button>
        )}
      {showFolderToolbar && editAccess && currentFolder ? (
        <Button icon={<LockOutlined aria-hidden="true" />} onClick={() => editAccess(currentFolder)}>
          Доступ к папке
        </Button>
      ) : null}
      {!compact && showRefresh && (
        <Button icon={<ReloadOutlined aria-hidden="true" />} loading={loading} onClick={refresh}>
          Обновить
        </Button>
      )}
    </div>
  );

  return catalog?.toolbarTarget ? createPortal(toolbar, catalog.toolbarTarget) : toolbar;
}
