/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { LockOutlined, ReloadOutlined } from '@ant-design/icons';
import { useAPIClient } from '@nocobase/client';
import { createPortal } from 'react-dom';
import { Alert, Button, Modal, Typography, message } from 'antd';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ProcessDocumentsApi,
  useDocumentsList,
  getDocumentErrorText as getErrorText,
} from '../../../entities/process-document';
import type {
  DocumentFolderDto as FolderItem,
  ProcessDocumentDto as FileItem,
  DocumentRequestScope,
} from '../../../entities/process-document';
import {
  DocumentBrowser,
  CatalogUploadButton,
  DocumentUploadButton,
  openDocumentFolderDialog,
  openDocumentRenameDialog,
} from './DocumentBrowser';
import { DocumentIntegrityDialog, issueText } from './DocumentIntegrityDialog';
import { DocumentsList, FormDocumentListContext, type ExtraDocumentFolder } from './DocumentsList';
import { DocumentFolderAccessDialog } from './DocumentFolderAccessDialog';
import { documentActions, openDocumentTab, DocumentPreviewDialog, downloadDocument } from './DocumentPreviewDialog';
import { useDocumentArchive } from './DocumentArchiveDialog';
import { useFolderWrites } from '../model/useFolderWrites';
import { useShipmentCargoFolders } from '../model/useShipmentCargoFolders';
import type { FolderGesture } from '../model/useFolderBack';
import { DocumentCatalogContext } from './DocumentCatalogContext';
import { DocumentUploadPicker, type UploadPicker } from './DocumentUploadPicker';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  shipmentDepartmentFolders,
} from '../../../../contracts/processDocuments';
import type { CompanyRequestFolderName } from '../../../../contracts/processDocuments';
import { isCompanyRequestFolder } from '../../../../contracts/processDocuments';

type ProcessResourceKey = string | number;

function virtualFolderKey(name: CompanyRequestFolderName) {
  return name === companyRequestFolderTitle ? 'virtual:requests' : 'virtual:corporate';
}

function scopeArchivePath(scope: DocumentRequestScope | null): string[] | undefined {
  if (!scope) return;
  if (scope.shipmentId != null) return ['shipment:' + scope.shipmentId];
  if ('cargoOrderId' in scope) return ['cargoOrder:' + scope.cargoOrderId];
  if ('runId' in scope && scope.runId != null)
    return ['run:' + scope.runId + (scope.companyId == null ? '' : ':' + scope.companyId)];
  if (!('companyId' in scope) || scope.companyId == null) return;
  const area = 'companyArea' in scope ? scope.companyArea : undefined;
  if (!area) return ['corporate:' + scope.companyId];
  if (area === 'company') return ['company:' + scope.companyId];
  if (area === 'permits') return ['company:' + scope.companyId, 'permits:' + scope.companyId];
  return ['agreements:' + scope.companyId + ':' + area.slice('contract:'.length)];
}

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
  titleAsHeading?: boolean;
  rootFolderId?: ProcessResourceKey | null;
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
  parentFolders?: {
    root: () => void;
    back: () => void;
    cargoId: ProcessResourceKey;
    shipmentId: ProcessResourceKey;
    orderId: string;
    orderTitle: string;
    gesture: FolderGesture;
  };
}) {
  const apiClient = useAPIClient();
  const archive = useDocumentArchive();
  const catalog = useContext(DocumentCatalogContext);
  const [modal, modalHolder] = Modal.useModal();
  const api = useMemo(() => new ProcessDocumentsApi(apiClient), [apiClient]);
  const [accessFolder, setAccessFolder] = useState<FolderItem>();
  const [checkingId, setCheckingId] = useState<string>();
  const [preview, setPreview] = useState<FileItem>();
  const [emptyTrail, setEmptyTrail] = useState<CompanyRequestFolderName[]>([]);
  const gesture: FolderGesture = useRef();
  const uploadPicker = useRef<UploadPicker>(null);

  const {
    permissions,
    currentFolder,
    breadcrumbs,
    folders,
    files,
    unavailableFiles,
    storageIssue,
    emptyRequestFolders,
    virtualFolderWrite,
    canWrite: effectiveCanWrite,
    canDelete,
    loading,
    error,
    forbidden,
    folderId,
    rootTitle,
    rootPath,
    setFolderId,
    load,
  } = useDocumentsList(
    api,
    requestScope,
    rootFolderId,
    parentFolders ? null : catalog?.initialFolderId ?? rootFolderId,
  );

  const canManageAccess = (catalog?.manageAccess ?? !readOnly) && !error && permissions.canManageAccess;
  const canRename = !readOnly && !error && !loading && permissions.canRename;
  const compact = !!catalog;
  const isVirtual = emptyTrail.length > 0;
  const atRoot = folderId === rootFolderId && !isVirtual;
  const canWriteAtLocation = !uploadInsideFoldersOnly || !atRoot;
  const supportsDraftDestination =
    requestScope && (requestScope.shipmentId != null || ('runId' in requestScope && requestScope.runId != null));
  const canDrop =
    !readOnly &&
    allowUpload &&
    !loading &&
    effectiveCanWrite &&
    (!isVirtual || !virtualFolderWrite || virtualFolderWrite[emptyTrail[emptyTrail.length - 1]] === true);
  const canUpload = canDrop && canWriteAtLocation;
  const destinationKey = JSON.stringify([requestScope, folderId, emptyTrail]);

  const cargo = useShipmentCargoFolders(
    requestScope?.shipmentId != null &&
      breadcrumbs.length === 1 &&
      currentFolder?.title === 'Карго' &&
      !loading &&
      !error
      ? String(requestScope.shipmentId)
      : undefined,
  );
  const cargoScope = useMemo(() => (cargo.orderId ? { cargoOrderId: cargo.orderId } : null), [cargo.orderId]);
  const reportFolder = cargo.orderId ? undefined : catalog?.onFolderLocationChange;
  const reportChange = catalog?.onDocumentsChanged;
  const openFolder = useCallback(
    (id: FolderItem['id'] | null) => {
      setEmptyTrail([]);
      setFolderId(id);
    },
    [setFolderId],
  );
  const folderBreadcrumbs = useMemo(
    () => [
      ...(parentFolders
        ? [
            { title: 'Карго', open: parentFolders.back },
            { title: parentFolders.orderTitle, open: () => openFolder(null) },
          ]
        : []),
      ...breadcrumbs.map(({ id, title }) => ({ title, open: () => openFolder(id) })),
      ...emptyTrail.map((title, index) => ({ title, open: () => setEmptyTrail(emptyTrail.slice(0, index + 1)) })),
    ],
    [breadcrumbs, emptyTrail, openFolder, parentFolders],
  );
  useEffect(
    () =>
      reportFolder?.({
        id: folderId == null ? undefined : String(folderId),
        isVirtual: isVirtual || !!parentFolders,
        isCargoOrder: !!parentFolders,
        breadcrumbs: (atRoot || forbidden) && !parentFolders ? [] : folderBreadcrumbs,
      }),
    [reportFolder, folderId, isVirtual, atRoot, forbidden, folderBreadcrumbs, parentFolders],
  );
  const onFolderLocationChange = showRequestFolders ? catalog?.onCompanyFolderLocationChange : undefined;
  useEffect(() => onFolderLocationChange?.(atRoot), [atRoot, onFolderLocationChange]);

  const writes = useFolderWrites({
    api,
    scope: requestScope,
    folderId,
    virtualPath: emptyTrail,
    isCatalog: compact,
    openDialog: (save) => openDocumentFolderDialog(modal, save),
    showError: (text) => message.error(text),
    refreshFolder: async (parent) => {
      if (isVirtual) openFolder(parent);
      else await load();
    },
    onDocumentsChanged: reportChange,
  });

  const loadFile = useCallback(
    async (file: FileItem, signal?: AbortSignal): Promise<Blob> => {
      const response = await apiClient.request<Blob>({
        url: 'processDocuments:download',
        method: 'get',
        params: { documentId: file.id, draftToken: requestScope?.draftToken },
        responseType: 'blob',
        signal,
      });
      return response.data;
    },
    [apiClient, requestScope?.draftToken],
  );
  const fileTarget = useCallback(
    (file: FileItem) => ({
      ...documentActions(apiClient, file, { documentId: file.id, draftToken: requestScope?.draftToken }),
      name: file.title,
      size: file.file_size,
      load: (signal?: AbortSignal) => loadFile(file, signal),
    }),
    [loadFile, apiClient, requestScope?.draftToken],
  );
  const previewTarget = useMemo(() => preview && fileTarget(preview), [preview, fileTarget]);
  const downloadFile = useCallback(
    async (file: FileItem) => {
      try {
        await downloadDocument(fileTarget(file));
      } catch (error) {
        message.error(getErrorText(error, 'Не удалось скачать документ.'));
      }
    },
    [fileTarget],
  );

  function renameEntry(kind: 'file' | 'folder', item: FolderItem | FileItem) {
    const original = 'original_filename' in item ? item.original_filename : undefined;
    openDocumentRenameDialog(modal, kind, item.title, original, async (name) => {
      try {
        await api.renameEntry(kind, item.id, name, requestScope?.draftToken);
        reportChange?.();
        if (kind === 'file') setPreview(undefined);
        await load();
      } catch (reason) {
        message.error(getErrorText(reason, 'Не удалось сохранить имя.'));
        throw reason;
      }
    });
  }

  const deleteFile = useCallback(
    (file: FileItem) => {
      modal.confirm({
        title: `Удалить файл «${file.title}»?`,
        content: 'Файл будет безвозвратно удалён из CRM и хранилища. Восстановить его будет невозможно.',
        okText: 'Удалить',
        okButtonProps: { danger: true },
        cancelText: 'Отмена',
        onOk: async () => {
          await api.deleteFile(file.id, requestScope?.draftToken);
          reportChange?.();
          await load();
        },
      });
    },
    [api, load, modal, reportChange, requestScope],
  );

  const deleteFolder = useCallback(
    async (folder: FolderItem) => {
      try {
        const summary = await api.folderDeleteSummary(folder.id, requestScope?.draftToken);
        modal.confirm({
          title: `Удалить папку «${folder.title}»?`,
          content: `Будут удалены папка «${folder.title}», ${summary.folders || 0} вложенных папок и ${
            summary.files || 0
          } файлов. Все файлы будут безвозвратно удалены из хранилища.`,
          okText: 'Удалить папку',
          okButtonProps: { danger: true },
          cancelText: 'Отмена',
          onOk: async () => {
            await api.deleteFolder(folder.id, requestScope?.draftToken);
            reportChange?.();
            await load();
          },
        });
      } catch (err) {
        message.error(getErrorText(err, 'Не удалось подготовить удаление папки'));
      }
    },
    [api, load, modal, reportChange, requestScope],
  );

  const orderParents = useMemo(
    () =>
      cargo.orderId && cargo.orderTitle && currentFolder && requestScope?.shipmentId != null
        ? {
            shipmentId: requestScope.shipmentId,
            cargoId: currentFolder.id,
            orderId: cargo.orderId,
            orderTitle: cargo.orderTitle,
            root: () => openFolder(null),
            back: cargo.close,
            gesture,
          }
        : undefined,
    [cargo.orderId, cargo.orderTitle, cargo.close, currentFolder, openFolder, requestScope?.shipmentId],
  );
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
  const virtualChildren =
    emptyTrail.at(-1) === companyRequestFolderTitle &&
    (!virtualFolderWrite || virtualFolderWrite[companyRequestFolderTypes.our_companies] !== undefined)
      ? [companyRequestFolderTypes.our_companies]
      : [];
  const virtualNames = isVirtual
    ? virtualChildren
    : showRequestFolders && !loading && !error
      ? emptyRequestFolders ?? []
      : [];
  const isSavedCustoms =
    requestScope?.shipmentId != null ||
    (requestScope !== null && 'runId' in requestScope && requestScope.runId != null);
  const canDeleteEntries = canDelete && (isSavedCustoms || !readOnly);
  const uploadDenied =
    (isSavedCustoms || requestScope?.draftToken) &&
    canWriteAtLocation &&
    !readOnly &&
    !loading &&
    !error &&
    !storageIssue &&
    !effectiveCanWrite;
  const rootLabel = title ?? rootTitle ?? 'Документы';
  const path = [...(catalog?.path ?? [rootLabel]), ...folderBreadcrumbs.map((crumb) => crumb.title)];
  const scopePath = parentFolders ? ['shipment:' + parentFolders.shipmentId] : scopeArchivePath(requestScope);
  const downloadFolder =
    catalog?.downloadFolder ?? (scopePath && ((...keys: string[]) => archive.open([...scopePath, ...keys])));
  function download(key: string) {
    downloadFolder?.(
      ...(parentFolders ? ['folder:' + parentFolders.cargoId, 'order:' + parentFolders.orderId] : []),
      ...(rootPath ?? []),
      ...breadcrumbs.map(({ id }) => 'folder:' + id),
      ...emptyTrail.map(virtualFolderKey),
      key,
    );
  }
  function target(name?: string, id?: FolderItem['id'], virtualChild?: CompanyRequestFolderName) {
    const destination = (name ? [...path, name] : path).join(' / ');
    const reserved = !name
      ? [...virtualNames, ...(atRoot ? extraFolders.map((item) => item.title) : [])]
      : virtualChild === companyRequestFolderTitle
        ? [companyRequestFolderTypes.our_companies]
        : [];
    return writes.target(destination, id, virtualChild, reserved);
  }
  const currentTarget = target();
  const showFolderToolbar = !compact && !folderActionsInMenu && !isVirtual;
  const isCompanyFolder = requestScope && 'companyArea' in requestScope && requestScope.companyArea === 'company';
  function isManagedFolder(folder: FolderItem, parents: readonly { title: string }[]) {
    if (rootFolderId !== null) return false;
    if (!parents.length && requestScope?.shipmentId != null)
      return shipmentDepartmentFolders.some((name) => name === folder.title);
    if (!isCompanyFolder) return false;
    if (!parents.length) return isCompanyRequestFolder(folder.title);
    return (
      parents.length === 1 &&
      isCompanyRequestFolder(parents[0].title) &&
      Object.values(companyRequestFolderTypes).some((type) => type === folder.title)
    );
  }
  const accessPath =
    accessFolder &&
    [
      ...(catalog?.path ?? [rootLabel]),
      ...(parentFolders ? folderBreadcrumbs : breadcrumbs).map(({ title }) => title),
      ...(String(accessFolder.id) === String(folderId) ? [] : [accessFolder.title]),
    ].join(' / ');
  const hasToolbar = compact
    ? canUpload || (allowUpload && uploadDenied)
    : showRefresh ||
      (allowUpload && canWriteAtLocation && !readOnly) ||
      (showFolderToolbar && currentFolder && (canManageAccess || canRename));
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
        <CatalogUploadButton key={destinationKey} picker={uploadPicker} busy={writes.busy} target={currentTarget} />
      ) : (
        currentTarget &&
        (canUpload || (allowUpload && uploadDenied)) && (
          <DocumentUploadButton
            key={destinationKey}
            busy={writes.busy}
            disabled={!canUpload}
            destination={folderBreadcrumbs.at(-1)?.title}
            upload={currentTarget.upload}
            createFolder={canUpload ? currentTarget.createFolder : undefined}
          />
        )
      )}
      {showFolderToolbar &&
        canRename &&
        currentFolder &&
        currentFolder.canRename !== false &&
        !isManagedFolder(currentFolder, breadcrumbs.slice(0, -1)) && (
          <Button onClick={() => renameEntry('folder', currentFolder)}>Переименовать папку</Button>
        )}
      {showFolderToolbar && canManageAccess && currentFolder ? (
        <Button icon={<LockOutlined />} onClick={() => setAccessFolder(currentFolder)}>
          Доступ к папке
        </Button>
      ) : null}
      {!compact && showRefresh && (
        <Button icon={<ReloadOutlined />} loading={loading} onClick={load}>
          Обновить
        </Button>
      )}
    </div>
  );
  return (
    <DocumentBrowser
      gesture={parentFolders?.gesture ?? gesture}
      back={
        compact || !folderBreadcrumbs.length ? undefined : folderBreadcrumbs.at(-2)?.open ?? (() => openFolder(null))
      }
      title={titleAsHeading ? rootLabel : undefined}
    >
      {cargo.error && (
        <Alert type="warning" message={cargo.error} action={<Button onClick={cargo.retry}>Повторить</Button>} />
      )}
      {modalHolder}
      {archive.dialog}
      {error ? <Alert type="warning" showIcon message={error} /> : null}
      {!error && storageIssue && (
        <Alert
          type="warning"
          showIcon
          message={issueText[storageIssue]}
          action={
            <Button loading={loading} onClick={load}>
              Проверить повторно
            </Button>
          }
        />
      )}
      {!error && !isVirtual && !!unavailableFiles?.length && (
        <Alert
          type="warning"
          showIcon
          message="Недоступные документы"
          description={
            <div style={{ maxHeight: 160, overflow: 'auto' }}>
              {unavailableFiles.map((file) => (
                <div key={file.id} style={{ overflowWrap: 'anywhere' }}>
                  <strong>{file.title}</strong> — {issueText[file.reason]}
                  {canManageAccess && !readOnly && (
                    <Button type="link" disabled={loading} onClick={() => setCheckingId(file.id)}>
                      Проверить
                    </Button>
                  )}
                </div>
              ))}
            </div>
          }
        />
      )}
      {checkingId && canManageAccess && !readOnly && (
        <DocumentIntegrityDialog
          api={api}
          documentId={checkingId}
          onChanged={() => {
            reportChange?.();
            load();
          }}
          onClose={() => setCheckingId(undefined)}
        />
      )}
      {uploadDenied && <Alert type="info" showIcon message="У вас нет права загружать документы в разделе ВЭД." />}
      {hasPendingDraft ? (
        <Alert type="info" showIcon message="Документы будут прикреплены к карточке ДТ после сохранения формы." />
      ) : null}
      {catalog?.toolbarTarget ? createPortal(toolbar, catalog.toolbarTarget) : toolbar}

      {!catalog && (!atRoot || !!parentFolders) && (
        <div className="process-documents-breadcrumbs">
          <Button
            type="link"
            className="process-documents-crumb"
            onClick={parentFolders?.root ?? (() => openFolder(null))}
          >
            {titleAsHeading ? 'К списку файлов' : rootLabel}
          </Button>
          {folderBreadcrumbs.map((crumb, index) => (
            <React.Fragment key={index}>
              <span>/</span>
              {index === folderBreadcrumbs.length - 1 ? (
                <Typography.Text strong>{crumb.title}</Typography.Text>
              ) : (
                <Button type="link" className="process-documents-crumb" onClick={crumb.open}>
                  {crumb.title}
                </Button>
              )}
            </React.Fragment>
          ))}
        </div>
      )}

      {!isVirtual && folderId === rootFolderId ? children : null}
      {(canDrop || writes.busy) && <DocumentUploadPicker ref={uploadPicker} key={destinationKey} />}
      <DocumentsList
        uploadPicker={canDrop || writes.busy ? uploadPicker : undefined}
        allowDropAtCurrentFolder={canWriteAtLocation}
        uploadTo={
          canDrop && !writes.busy ? (folder) => (folder ? target(folder.title, folder.id) : currentTarget) : undefined
        }
        {...(supportsDraftDestination && {
          draftFolderId: folderId,
          allowDraftDrop: !readOnly && !loading && effectiveCanWrite,
        })}
        loading={loading || cargo.loading}
        files={isVirtual ? [] : files}
        extraFolders={[
          ...cargo.folders.map((folder) => ({ ...folder, download: downloadFolder && (() => download(folder.id)) })),
          ...(!isVirtual && folderId === rootFolderId ? extraFolders : []),
          ...virtualNames.map((name) => ({
            id: `virtual-folder:${name}`,
            title: name,
            download:
              downloadFolder && name !== companyRequestFolderTypes.contracts
                ? () => download(virtualFolderKey(name))
                : undefined,
            uploadTarget:
              canDrop && !writes.busy && (!virtualFolderWrite || virtualFolderWrite[name] === true)
                ? target(name, undefined, name)
                : undefined,
            open: () => setEmptyTrail((previous) => [...previous, name]),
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
          folders: isVirtual ? [] : folders,
          folderId: isVirtual || folderId === rootFolderId ? null : folderId,
          breadcrumbs,
          hideActions: (folder) => isManagedFolder(folder, breadcrumbs),
          downloadFolder: downloadFolder && ((folder) => download('folder:' + folder.id)),
          editAccess: canManageAccess
            ? (folder) => {
                if (atRoot && isCompanyFolder && editRequestAccess && isCompanyRequestFolder(folder.title))
                  editRequestAccess();
                else setAccessFolder(folder);
              }
            : undefined,
          setFolderId,
          renameFolder: canRename ? (folder) => renameEntry('folder', folder) : undefined,
          deleteFolder: canDeleteEntries ? deleteFolder : undefined,
        }}
        deleteFile={canDeleteEntries ? deleteFile : undefined}
        downloadFile={downloadFile}
        previewFile={(file) => {
          if (!openDocumentTab(fileTarget(file))) setPreview(file);
        }}
        renameFile={canRename ? (file) => renameEntry('file', file) : undefined}
      />
      {previewTarget && (
        <DocumentPreviewDialog
          file={previewTarget}
          onClose={() => setPreview(undefined)}
          onRename={!compact && canRename && preview ? () => renameEntry('file', preview) : undefined}
        />
      )}
      {canManageAccess && accessFolder ? (
        <DocumentFolderAccessDialog
          key={String(accessFolder.id)}
          scope={requestScope ?? undefined}
          onPatternSaved={async () => {
            catalog?.onAccessChanged?.();
            reportChange?.();
            await load();
          }}
          folder={accessFolder}
          api={api}
          companyId={requestScope && 'companyId' in requestScope ? requestScope.companyId : undefined}
          virtualParentId={String(accessFolder.id).startsWith('virtual-folder:') ? folderId : undefined}
          path={accessPath}
          onClose={() => setAccessFolder(undefined)}
          onSave={async (grants) => {
            if (requestScope && accessFolder.id === `virtual-folder:${companyRequestFolderTypes.our_companies}`) {
              const parent = await api.ensureRequestFolder(requestScope, folderId, emptyTrail);
              const id = await api.ensureRequestFolder(requestScope, parent, [companyRequestFolderTypes.our_companies]);
              if (id === null) throw new Error('Папка не найдена.');
              await api.setFolderAccess(id, grants, null);
              reportChange?.();
              setEmptyTrail([]);
              if (emptyTrail.length) setFolderId(parent);
              else await load();
            } else {
              await api.setFolderAccess(accessFolder.id, grants, accessFolder.grants ?? null);
              reportChange?.();
              await load();
            }
            catalog?.onAccessChanged?.();
            setAccessFolder(undefined);
          }}
        />
      ) : null}
    </DocumentBrowser>
  );
}
