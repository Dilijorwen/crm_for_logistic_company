/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useAPIClient } from '@nocobase/client';
import { Alert, Modal, message } from 'antd';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ProcessDocumentsApi, processDocumentTarget } from '../../../entities/process-document';
import type {
  DocumentFolderDto as FolderItem,
  ProcessDocumentDto as FileItem,
  DocumentRequestScope,
} from '../../../entities/process-document';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  isCompanyRequestFolder,
  type DocumentIdentifier,
} from '../../../../contracts/processDocuments';
import { catalogAttachmentsChanged, documentOwner, recordAttachmentsChangedEvent } from '../model/formDocumentDraft';
import { virtualFolderKey } from '../model/scopedDocumentFolders';
import { useScopedFolderUploads } from '../model/useScopedFolderUploads';
import { useScopedFolderNavigation, type OrderParentFolders } from '../model/useScopedFolderNavigation';
import { DocumentBrowser, openDocumentFolderDialog } from './DocumentBrowser';
import { scopedEditActions } from './documentEntryActions';
import { DocumentsList, FormDocumentListContext, type ExtraDocumentFolder } from './DocumentsList';
import { openDocumentTab, DocumentPreviewDialog, downloadWithFeedback } from './DocumentPreviewDialog';
import { useDocumentArchive } from './DocumentArchiveDialog';
import { DocumentCatalogContext } from './DocumentCatalogContext';
import { DocumentUploadPicker, type UploadPicker } from './DocumentUploadPicker';
import { ScopedDocumentAlerts } from './ScopedDocumentAlerts';
import { ScopedFolderAccess } from './ScopedFolderAccess';
import { ScopedFolderHeader } from './ScopedFolderHeader';

export function ScopedDocuments({
  requestScope,
  title,
  titleAsHeading = false,
  rootFolderId = null,
  readOnly = false,
  allowUpload = true,
  uploadInsideFoldersOnly = false,
  folderActionsInMenu = false,
  showRefresh = true,
  showRequestFolders = false,
  editRequestAccess,
  extraFolders = [],
  children,
  hasPendingDraft = false,
  fixedFolderMessage = false,
  parentFolders,
}: {
  requestScope: DocumentRequestScope | null;
  title?: string;
  titleAsHeading?: boolean | 'section' | 'card';
  rootFolderId?: DocumentIdentifier | null;
  readOnly?: boolean;
  allowUpload?: boolean;
  uploadInsideFoldersOnly?: boolean;
  folderActionsInMenu?: boolean;
  showRefresh?: boolean;
  showRequestFolders?: boolean;
  editRequestAccess?: () => void;
  extraFolders?: ExtraDocumentFolder[];
  children?: React.ReactNode;
  hasPendingDraft?: boolean;
  fixedFolderMessage?: boolean;
  parentFolders?: OrderParentFolders;
}) {
  const apiClient = useAPIClient();
  const archive = useDocumentArchive();
  const catalog = useContext(DocumentCatalogContext);
  const [modal, modalHolder] = Modal.useModal();
  const api = useMemo(() => new ProcessDocumentsApi(apiClient), [apiClient]);
  const [accessFolder, setAccessFolder] = useState<FolderItem>();
  const [preview, setPreview] = useState<FileItem>();
  const uploadPicker = useRef<UploadPicker>(null);
  const navigation = useScopedFolderNavigation({
    api,
    requestScope,
    title,
    rootFolderId,
    parentFolders,
    showRequestFolders,
    catalog,
    openArchive: archive.open,
  });
  const {
    listing,
    cargo,
    cargoScope,
    orderParents,
    atRoot,
    isVirtual,
    virtualNames,
    download,
    isCompanyFolder,
    isManagedFolder,
    isSavedCustoms,
  } = navigation;
  const {
    permissions,
    breadcrumbs,
    folders,
    files,
    unavailableFiles,
    storageIssue,
    canDelete,
    loading,
    error,
    forbidden,
    folderId,
    setFolderId,
    load,
  } = listing;
  const owner = documentOwner(requestScope);
  const resource = owner?.resource;
  const ownerId = owner?.id;
  const event = owner && recordAttachmentsChangedEvent(owner.resource, owner.id);
  const draft = useContext(FormDocumentListContext);
  const bus = apiClient.app?.eventBus;
  const reportChange = useCallback(() => {
    if (bus && event) {
      bus.dispatchEvent(new CustomEvent(event, { detail: api }));
      bus.dispatchEvent(new CustomEvent(catalogAttachmentsChanged, { detail: { resource, id: ownerId } }));
    } else catalog?.onDocumentsChanged?.();
  }, [bus, event, api, catalog, resource, ownerId]);
  useEffect(() => {
    if (!event || !bus) return;
    const refresh = (change: Event) => {
      if (change instanceof CustomEvent && change.detail === api) return;
      setPreview(undefined);
      load();
    };
    bus.addEventListener(event, refresh);
    return () => bus.removeEventListener(event, refresh);
  }, [event, bus, api, load]);
  useEffect(() => {
    setAccessFolder(undefined);
    setPreview(undefined);
  }, [navigation.ownerKey]);

  const canManageAccess = (catalog?.manageAccess ?? !readOnly) && !error && !!permissions.canManageAccess;
  const canRename = !readOnly && !error && !loading && !!permissions.canRename;
  const compact = !!catalog;
  const canDeleteEntries =
    canDelete && (isSavedCustoms || !readOnly) && (!draft || Boolean(draft.stageRemoval && owner));
  const uploads = useScopedFolderUploads({
    api,
    scope: requestScope,
    navigation,
    extraFolders,
    readOnly,
    allowUpload,
    uploadInsideFoldersOnly,
    isCatalog: compact,
    openDialog: (save) => openDocumentFolderDialog(modal, save),
    showError: (text) => message.error(text),
    onDocumentsChanged: reportChange,
  });

  const fileTarget = useCallback(
    (file: FileItem) => processDocumentTarget(apiClient, file, requestScope?.draftToken),
    [apiClient, requestScope?.draftToken],
  );
  const previewTarget = useMemo(() => preview && fileTarget(preview), [preview, fileTarget]);
  const downloadFile = useCallback((file: FileItem) => downloadWithFeedback(fileTarget(file)), [fileTarget]);

  const edits = scopedEditActions({
    modal,
    api,
    draftToken: requestScope?.draftToken,
    onChange: reportChange,
    stageRemoval:
      draft?.stageRemoval && owner
        ? (kind, id, deletionVersion) =>
            draft.stageRemoval?.(owner.resource, owner.id, kind, id, deletionVersion, [
              ...(listing.rootPath ?? []),
              ...breadcrumbs.map((folder) => 'folder:' + folder.id),
            ])
        : undefined,
    closePreview: () => setPreview(undefined),
    reload: load,
  });

  if (orderParents && cargoScope)
    return (
      <FormDocumentListContext.Provider value={null}>
        <ScopedDocuments
          key={orderParents.orderId}
          requestScope={cargoScope}
          parentFolders={orderParents}
          title={title}
          titleAsHeading={titleAsHeading}
          readOnly={readOnly}
          allowUpload={allowUpload}
          folderActionsInMenu
          showRefresh={false}
        />
      </FormDocumentListContext.Provider>
    );
  if (forbidden && !parentFolders)
    return fixedFolderMessage ? <Alert type="info" showIcon message="Нет доступа к выбранной папке." /> : null;

  return (
    <DocumentBrowser
      gesture={navigation.gesture}
      back={navigation.back}
      title={titleAsHeading ? navigation.rootLabel : undefined}
      variant={typeof titleAsHeading === 'string' ? titleAsHeading : undefined}
    >
      {modalHolder}
      {archive.dialog}
      <ScopedDocumentAlerts
        key={navigation.ownerKey}
        api={api}
        navigation={navigation}
        canCheck={canManageAccess && !readOnly}
        uploadDenied={uploads.uploadDenied}
        hasPendingDraft={hasPendingDraft}
        reportChange={reportChange}
      />
      <ScopedFolderHeader
        navigation={navigation}
        titleAsHeading={Boolean(titleAsHeading)}
        showRefresh={showRefresh}
        folderActionsInMenu={folderActionsInMenu}
        uploads={uploads}
        uploadPicker={uploadPicker}
        renameFolder={canRename ? edits.renameFolder : undefined}
        editAccess={canManageAccess ? setAccessFolder : undefined}
      />
      {atRoot ? children : null}
      {uploads.showPicker && <DocumentUploadPicker ref={uploadPicker} key={uploads.destinationKey} />}
      <DocumentsList
        uploadPicker={uploads.showPicker ? uploadPicker : undefined}
        allowDropAtCurrentFolder={uploads.allowDropAtCurrentFolder}
        uploadTo={uploads.uploadTo}
        {...uploads.draft}
        loading={loading || cargo.loading}
        files={isVirtual ? [] : files.filter((file) => !draft?.removals?.includes('file:' + file.id))}
        extraFolders={[
          ...cargo.folders.map((folder) => ({
            ...folder,
            file_size: listing.orderSizes ? listing.orderSizes[folder.id] ?? 0 : undefined,
            download: download && (() => download(folder.id)),
          })),
          ...(atRoot ? extraFolders : []),
          ...virtualNames.map((name) => ({
            id: `virtual-folder:${name}`,
            title: name,
            file_size: 0,
            download:
              download && name !== companyRequestFolderTypes.contracts
                ? () => download(virtualFolderKey(name))
                : undefined,
            uploadTarget: uploads.virtualTarget(name),
            open: () => navigation.openVirtual(name),
            ...(name === companyRequestFolderTitle && { editAccess: editRequestAccess }),
            ...(compact &&
              canManageAccess &&
              name === companyRequestFolderTypes.our_companies && {
                editAccess: () => setAccessFolder({ id: `virtual-folder:${name}`, title: name }),
              }),
          })),
        ]}
        hasOtherEntries={
          !!storageIssue || (!isVirtual && (!!unavailableFiles?.length || !!(children && folderId === rootFolderId)))
        }
        folderNavigation={{
          folders: isVirtual ? [] : folders.filter((folder) => !draft?.removals?.includes('folder:' + folder.id)),
          folderId: isVirtual || atRoot ? null : folderId,
          breadcrumbs,
          hideActions: (folder) => isManagedFolder(folder, breadcrumbs),
          downloadFolder: download && ((folder) => download('folder:' + folder.id)),
          editAccess: canManageAccess
            ? (folder) => {
                if (atRoot && isCompanyFolder && editRequestAccess && isCompanyRequestFolder(folder.title))
                  editRequestAccess();
                else setAccessFolder(folder);
              }
            : undefined,
          setFolderId,
          renameFolder: canRename ? edits.renameFolder : undefined,
          deleteFolder: canDeleteEntries ? edits.deleteFolder : undefined,
        }}
        deleteFile={canDeleteEntries ? edits.deleteFile : undefined}
        downloadFile={downloadFile}
        previewFile={(file) => {
          if (!openDocumentTab(fileTarget(file))) setPreview(file);
        }}
        renameFile={canRename ? edits.renameFile : undefined}
      />
      {previewTarget && (
        <DocumentPreviewDialog
          file={previewTarget}
          onClose={() => setPreview(undefined)}
          onRename={!compact && canRename && preview ? () => edits.renameFile(preview) : undefined}
        />
      )}
      {canManageAccess && accessFolder && (
        <ScopedFolderAccess
          key={String(accessFolder.id)}
          api={api}
          requestScope={requestScope}
          navigation={navigation}
          accessFolder={accessFolder}
          onClose={() => setAccessFolder(undefined)}
        />
      )}
    </DocumentBrowser>
  );
}
