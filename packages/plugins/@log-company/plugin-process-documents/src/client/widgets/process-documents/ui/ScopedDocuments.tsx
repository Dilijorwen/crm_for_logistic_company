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
import { useDocumentSharing } from './useDocumentSharing';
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
  type CompanyRequestFolderName,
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
import { DocumentTreeContext } from './DocumentTreeRow';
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
  branchFolderId,
  initialChildId,
  tree,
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
  branchFolderId?: DocumentIdentifier;
  initialChildId?: DocumentIdentifier;
  tree?: EventTarget;
}) {
  const apiClient = useAPIClient();
  const archive = useDocumentArchive();
  const catalog = useContext(DocumentCatalogContext);
  const [modal, modalHolder] = Modal.useModal();
  const api = useMemo(() => new ProcessDocumentsApi(apiClient), [apiClient]);
  const [access, setAccess] = useState<{ folder: FolderItem; parents?: CompanyRequestFolderName[] }>();
  const editAccess = (folder: FolderItem) => setAccess({ folder });
  const updates = useMemo(() => tree ?? new EventTarget(), [tree]);
  const nested = !!useContext(DocumentTreeContext);
  const [preview, setPreview] = useState<FileItem>();
  const uploadPicker = useRef<UploadPicker>(null);
  const navigation = useScopedFolderNavigation({
    api,
    requestScope,
    title,
    rootFolderId,
    parentFolders,
    branchFolderId,
    showRequestFolders,
    catalog,
    openArchive: archive.open,
  });
  const {
    listing,
    cargo,
    atRoot,
    archiveKeys,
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
    } else {
      updates.dispatchEvent(new CustomEvent('refresh', { detail: api }));
      catalog?.onDocumentsChanged?.();
    }
  }, [bus, event, api, catalog, resource, ownerId, updates]);
  useEffect(() => {
    const refresh = (change: Event) => {
      if (change instanceof CustomEvent && change.detail === api) return;
      setPreview(undefined);
      load();
    };
    updates.addEventListener('refresh', refresh);
    if (event) bus?.addEventListener(event, refresh);
    return () => {
      updates.removeEventListener('refresh', refresh);
      if (event) bus?.removeEventListener(event, refresh);
    };
  }, [event, bus, api, load, updates]);
  useEffect(() => {
    setAccess(undefined);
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
  const sharing = useDocumentSharing(fileTarget);
  const previewTarget = useMemo(() => preview && fileTarget(preview), [preview, fileTarget]);
  const downloadFile = useCallback((file: FileItem) => downloadWithFeedback(fileTarget(file)), [fileTarget]);

  const edits = scopedEditActions({
    modal,
    api,
    draftToken: requestScope?.draftToken,
    onChange: reportChange,
    stageRemoval:
      draft?.stageRemoval && owner
        ? (kind, id, deletionVersion) => {
            const folder = kind === 'folder' && folders.find((entry) => String(entry.id) === String(id));
            const folderPath = folder ? [...breadcrumbs.map(({ title }) => title), folder.title] : undefined;
            draft.stageRemoval?.(owner.resource, owner.id, kind, id, deletionVersion, archiveKeys, folderPath);
          }
        : undefined,
    closePreview: () => setPreview(undefined),
    reload: load,
  });

  if (forbidden && !parentFolders)
    return fixedFolderMessage && !nested ? (
      <Alert type="info" showIcon message="Нет доступа к выбранной папке." />
    ) : null;

  const picker = uploads.showPicker ? uploadPicker : undefined;
  const hasDraftPath = atRoot || String(breadcrumbs.at(-1)?.id) === String(folderId);
  const localDraft = !hasDraftPath
    ? null
    : draft?.atFolder?.(
        uploads.draftFolderId,
        archiveKeys,
        breadcrumbs.map(({ title }) => title),
        folders,
      ) ?? draft;

  function virtualFolder(
    name: CompanyRequestFolderName,
    parents: CompanyRequestFolderName[] = [],
  ): ExtraDocumentFolder {
    const trail = [...parents, name];
    const target = uploads.virtualTarget(trail);
    const folder = { id: 'virtual-folder:' + name, title: name };
    return {
      ...folder,
      treeKey: virtualFolderKey(name),
      file_size: 0,
      download:
        download && name !== companyRequestFolderTypes.contracts
          ? () => download(...trail.map(virtualFolderKey))
          : undefined,
      uploadTarget: target,
      editAccess:
        name === companyRequestFolderTitle
          ? editRequestAccess
          : compact && canManageAccess && name === companyRequestFolderTypes.our_companies
            ? () => setAccess({ folder, parents })
            : undefined,
      children: (
        <DocumentsList
          files={[]}
          extraFolders={navigation.virtualChildren(name).map((child) => virtualFolder(child, trail))}
          uploadPicker={picker}
          uploadTo={target && (() => target)}
        />
      ),
    };
  }

  const contents = (
    <>
      {sharing.dialog}
      {modalHolder}
      {archive.dialog}
      <ScopedDocumentAlerts
        key={navigation.ownerKey}
        api={api}
        navigation={navigation}
        canCheck={canManageAccess && !readOnly}
        uploadDenied={!nested && uploads.uploadDenied}
        hasPendingDraft={hasPendingDraft}
        reportChange={reportChange}
      />
      {!nested && (
        <ScopedFolderHeader
          navigation={navigation}
          refresh={() => updates.dispatchEvent(new Event('refresh'))}
          showRefresh={showRefresh}
          folderActionsInMenu={folderActionsInMenu}
          uploads={uploads}
          uploadPicker={uploadPicker}
          renameFolder={canRename ? edits.renameFolder : undefined}
          editAccess={canManageAccess ? editAccess : undefined}
        />
      )}
      {atRoot ? children : null}
      {uploads.showPicker && <DocumentUploadPicker ref={uploadPicker} key={uploads.destinationKey} />}
      <FormDocumentListContext.Provider value={localDraft}>
        <DocumentsList
          key={navigation.ownerKey}
          uploadPicker={picker}
          allowDropAtCurrentFolder={uploads.allowDropAtCurrentFolder}
          uploadTo={uploads.uploadTo}
          draftFolderId={uploads.draftFolderId}
          allowDraftDrop={uploads.allowDraftDrop}
          loading={loading || cargo.loading}
          files={files}
          extraFolders={[
            ...cargo.folders.map((folder) => ({
              ...folder,
              file_size: listing.orderSizes ? listing.orderSizes[folder.id] ?? 0 : undefined,
              download: download && (() => download(folder.id)),
              children: requestScope?.shipmentId != null && folderId != null && (
                <CargoBranch
                  parents={{
                    shipmentId: requestScope.shipmentId,
                    cargoId: folderId,
                    orderId: folder.orderId,
                    orderTitle: folder.title,
                  }}
                  title={title}
                  readOnly={readOnly}
                  allowUpload={allowUpload}
                  tree={updates}
                />
              ),
            })),
            ...(atRoot ? extraFolders : []),
            ...virtualNames.map((name) => virtualFolder(name)),
          ]}
          hasOtherEntries={!!error || !!storageIssue || !!unavailableFiles?.length || !!(children && atRoot)}
          folderNavigation={{
            folders,
            folderId: atRoot ? null : folderId,
            breadcrumbs,
            treeKey: (folder) => {
              if (!showRequestFolders || !isManagedFolder(folder, breadcrumbs)) return;
              if (isCompanyRequestFolder(folder.title)) return virtualFolderKey(companyRequestFolderTitle);
              if (folder.title === companyRequestFolderTypes.our_companies) return virtualFolderKey(folder.title);
            },
            initiallyExpanded: (folder) =>
              initialChildId === folder.id || !!catalog?.initialFolderIds?.includes(String(folder.id)),
            renderChildren: (folder) => (
              <ScopedDocuments
                requestScope={requestScope}
                parentFolders={parentFolders}
                branchFolderId={folder.id}
                initialChildId={uploads.createdFolder}
                rootFolderId={rootFolderId}
                title={navigation.rootLabel}
                readOnly={readOnly}
                allowUpload={allowUpload}
                uploadInsideFoldersOnly={uploadInsideFoldersOnly}
                showRequestFolders={showRequestFolders}
                tree={updates}
              />
            ),
            hideActions: (folder) => isManagedFolder(folder, breadcrumbs),
            downloadFolder: download && ((folder) => download('folder:' + folder.id)),
            editAccess: canManageAccess
              ? (folder) => {
                  if (atRoot && isCompanyFolder && editRequestAccess && isCompanyRequestFolder(folder.title))
                    editRequestAccess();
                  else editAccess(folder);
                }
              : undefined,
            renameFolder: canRename ? edits.renameFolder : undefined,
            deleteFolder: canDeleteEntries ? edits.deleteFolder : undefined,
          }}
          deleteFile={canDeleteEntries ? edits.deleteFile : undefined}
          downloadFile={downloadFile}
          shareFile={sharing.action}
          previewFile={(file) => {
            if (!openDocumentTab(fileTarget(file))) setPreview(file);
          }}
          renameFile={canRename ? edits.renameFile : undefined}
        />
      </FormDocumentListContext.Provider>
      {previewTarget && (
        <DocumentPreviewDialog
          file={previewTarget}
          onClose={() => setPreview(undefined)}
          onRename={!compact && canRename && preview ? () => edits.renameFile(preview) : undefined}
        />
      )}
      {canManageAccess && access && (
        <ScopedFolderAccess
          key={String(access.folder.id)}
          api={api}
          requestScope={requestScope}
          navigation={navigation}
          accessFolder={access.folder}
          virtualParents={access.parents}
          onChanged={reportChange}
          onClose={() => setAccess(undefined)}
        />
      )}
    </>
  );
  if (nested) return contents;
  return (
    <DocumentBrowser
      title={titleAsHeading && !compact ? navigation.rootLabel : undefined}
      variant={!compact && typeof titleAsHeading === 'string' ? titleAsHeading : undefined}
    >
      {contents}
    </DocumentBrowser>
  );
}

function CargoBranch({
  parents,
  title,
  readOnly,
  allowUpload,
  tree,
}: {
  parents: OrderParentFolders;
  title?: string;
  readOnly: boolean;
  allowUpload: boolean;
  tree: EventTarget;
}) {
  const requestScope = useMemo(() => ({ cargoOrderId: parents.orderId }), [parents.orderId]);
  return (
    <FormDocumentListContext.Provider value={null}>
      <ScopedDocuments
        requestScope={requestScope}
        parentFolders={parents}
        title={title}
        readOnly={readOnly}
        allowUpload={allowUpload}
        tree={tree}
      />
    </FormDocumentListContext.Provider>
  );
}
