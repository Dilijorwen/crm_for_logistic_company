/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { createContext, useContext, useMemo, useRef, useState } from 'react';
import { useAPIClient } from '@nocobase/client';
import { LoadingOutlined } from '@ant-design/icons';
import { Dropdown, Empty, Modal, Spin, message } from 'antd';
import { DocumentFileRow, DocumentFolderRow, DocumentTreeContext } from './DocumentTreeRow';
import { DocumentColumnContext, DocumentColumnHeader } from './DocumentColumns';
import { compareDocuments, defaultDocumentColumns } from '../model/documentColumns';
import type {
  DocumentFolderDto as FolderItem,
  DocumentRequestScope,
  ProcessDocumentDto,
  DocumentsListResponse,
} from '../../../entities/process-document';
import { ProcessDocumentsApi, useDocumentsList } from '../../../entities/process-document';
import { documentOwner, recordAttachmentsChangedEvent, catalogAttachmentsChanged } from '../model/formDocumentDraft';
import { useFolderWrites } from '../model/useFolderWrites';
import type { useFormDocumentDraft } from '../model/useFormDocumentDraft';
import type { DocumentUploadTarget } from '../model/uploadSelection';
import { DocumentBrowser, DocumentListHeading, openDocumentFolderDialog } from './DocumentBrowser';
import { documentEntryMenu, uploadMenu } from './DocumentActionsButton';
import { DocumentUploadPicker, type UploadPicker } from './DocumentUploadPicker';
import { DocumentCatalogContext } from './DocumentCatalogContext';

type FolderChanges = { drafts: number; removals: number; nameConflict?: boolean };

export interface FormDocumentListValue {
  footer?: React.ReactNode;
  undoRemoval?: (key: string) => void;
  removalField?: string;
  draftFolders?: ExtraDocumentFolder[];
  folderChanges?: (id: FolderItem['id']) => FolderChanges;
  atFolder?: (
    id: FolderItem['id'] | null | undefined,
    ancestors: string[],
    path?: string[],
    folders?: FolderItem[],
  ) => FormDocumentListValue;
  controls: (location: {
    folderId?: FolderItem['id'] | null;
    folderTitle?: string;
    canUpload: boolean;
  }) => React.ReactNode;
  files: ProcessDocumentDto[];
  removals?: string[];
  stageRemoval?: ReturnType<typeof useFormDocumentDraft>['stageRemoval'];
  renameFile?: (file: ProcessDocumentDto) => void;
  deleteFile?: (file: ProcessDocumentDto) => void;
  uploadTo?: (folderId?: FolderItem['id'] | null, title?: string) => DocumentUploadTarget;
}
export const FormDocumentListContext = createContext<FormDocumentListValue | null>(null);

export function EmptyFormDocumentList() {
  return (
    <DocumentBrowser title="Документы">
      <DocumentsList files={[]} />
    </DocumentBrowser>
  );
}

export interface ExtraDocumentFolder extends FolderItem {
  treeKey?: string;
  id: string;
  open?(): void;
  children?: React.ReactNode;
  initiallyExpanded?: boolean;
  changes?: FolderChanges;
  download?(): void;
  editAccess?(): void;
  uploadScope?: DocumentRequestScope;
  uploadTarget?: DocumentUploadTarget;
}

interface DocumentsListProps<FileItem extends ProcessDocumentDto> {
  loading?: boolean;
  files: FileItem[];
  folderNavigation?: {
    folders: FolderItem[];
    folderId: string | number | null;
    breadcrumbs: DocumentsListResponse['breadcrumbs'];
    hideActions?: (folder: FolderItem) => boolean;
    downloadFolder?: (folder: FolderItem) => void;
    editAccess?: (folder: FolderItem) => void;
    treeKey?: (folder: FolderItem) => string | undefined;
    renderChildren?: (folder: FolderItem) => React.ReactNode;
    initiallyExpanded?: (folder: FolderItem) => boolean;
    setFolderId?: (id: string | number | null) => void;
    deleteFolder?: (folder: FolderItem) => Promise<void>;
    renameFolder?: (folder: FolderItem) => void;
  };
  deleteFile?: (file: FileItem) => void;
  deleteDisabled?: boolean;
  downloadFile?: (file: FileItem) => void;
  shareFile?: (file: FileItem) => (() => void) | undefined;
  previewFile?: (file: FileItem) => void;
  renameFile?: (file: FileItem) => void;
  uploadTo?: (folder?: FolderItem) => DocumentUploadTarget | undefined;
  uploadPicker?: React.RefObject<UploadPicker>;
  draftFolderId?: FolderItem['id'] | null;
  allowDraftDrop?: boolean;
  allowDropAtCurrentFolder?: boolean;
  hasOtherEntries?: boolean;
  extraFolders?: ExtraDocumentFolder[];
  emptyDescription?: string;
  fileLocations?: {
    label: (file: FileItem) => string;
    folderLabel?: (folder: FolderItem) => string;
    open: (file: FileItem) => void;
  };
  fileKey?: (file: FileItem) => string;
}

type FileActions<Item extends ProcessDocumentDto> = Pick<
  DocumentsListProps<Item>,
  | 'shareFile'
  | 'previewFile'
  | 'renameFile'
  | 'deleteFile'
  | 'deleteDisabled'
  | 'downloadFile'
  | 'fileLocations'
  | 'fileKey'
>;

export function DocumentsList<FileItem extends ProcessDocumentDto>(props: DocumentsListProps<FileItem>) {
  const external = props.extraFolders?.find(({ uploadScope }) => uploadScope);
  if (external?.uploadScope) return <ExternalFolderList {...props} scope={external.uploadScope} folder={external} />;
  return <DocumentsListContents {...props} />;
}

function ExternalFolderList<FileItem extends ProcessDocumentDto>({
  scope,
  folder,
  ...props
}: DocumentsListProps<FileItem> & { scope: DocumentRequestScope; folder: ExtraDocumentFolder }) {
  const client = useAPIClient();
  const api = useMemo(() => new ProcessDocumentsApi(client), [client]);
  const catalog = useContext(DocumentCatalogContext);
  const [modal, holder] = Modal.useModal();
  const uploadPicker = useRef<UploadPicker>(null);
  const { canWrite, loading, load } = useDocumentsList(api, scope);
  const writes = useFolderWrites({
    api,
    scope,
    isCatalog: true,
    openDialog: (save) => openDocumentFolderDialog(modal, save),
    showError: (text) => message.error(text),
    refreshFolder: load,
    onDocumentsChanged: () => {
      const owner = documentOwner(scope);
      const bus = client.app?.eventBus;
      if (!owner || !bus) return catalog?.onDocumentsChanged?.();
      bus.dispatchEvent(new CustomEvent(recordAttachmentsChangedEvent(owner.resource, owner.id), { detail: api }));
      bus.dispatchEvent(new CustomEvent(catalogAttachmentsChanged, { detail: owner }));
    },
  });
  const uploadTarget =
    !loading && canWrite && !writes.busy
      ? writes.target([...(catalog?.path ?? []), folder.title].join(' / '))
      : undefined;
  return (
    <>
      {holder}
      {(canWrite || writes.busy) && <DocumentUploadPicker ref={uploadPicker} key={JSON.stringify(scope)} />}
      <DocumentsListContents
        {...props}
        uploadPicker={uploadPicker}
        extraFolders={props.extraFolders?.map((row) => (row === folder ? { ...row, uploadTarget } : row))}
      />
    </>
  );
}

function renderFile<Item extends ProcessDocumentDto>(
  file: Item,
  {
    shareFile,
    previewFile,
    renameFile,
    deleteFile,
    deleteDisabled,
    downloadFile,
    fileLocations,
    fileKey,
  }: FileActions<Item>,
  state?: { draft?: boolean; undo?: () => void },
) {
  const open = previewFile && (() => previewFile(file));
  const openLocation = fileLocations && (() => fileLocations.open(file));
  const items = documentEntryMenu({
    kind: 'file',
    share: state?.undo ? undefined : shareFile?.(file),
    preview: open,
    location: openLocation,
    download: downloadFile && file.canDownload !== false ? () => downloadFile(file) : undefined,
    rename: renameFile && (() => renameFile(file)),
    remove: deleteFile && (() => deleteFile(file)),
    deleteDisabled,
  });
  return (
    <DocumentFileRow
      {...state}
      key={`file-${fileKey?.(file) ?? file.id}`}
      item={file}
      items={items}
      open={open}
      location={fileLocations && openLocation ? { label: fileLocations.label(file), open: openLocation } : undefined}
    />
  );
}

function DocumentsListContents<FileItem extends ProcessDocumentDto>({
  loading,
  files,
  folderNavigation,
  deleteFile,
  deleteDisabled,
  downloadFile,
  shareFile,
  previewFile,
  renameFile,
  uploadTo,
  uploadPicker,
  draftFolderId,
  allowDraftDrop = true,
  allowDropAtCurrentFolder = true,
  hasOtherEntries,
  extraFolders = [],
  emptyDescription = 'Папка пуста',
  fileLocations,
  fileKey,
}: DocumentsListProps<FileItem>) {
  const folders = folderNavigation?.folders ?? [];
  const { folderId, breadcrumbs, editAccess, setFolderId, downloadFolder, deleteFolder, renameFolder } =
    folderNavigation ?? {};
  const draft = useContext(FormDocumentListContext);
  const nested = !!useContext(DocumentTreeContext);
  const catalog = useContext(DocumentCatalogContext);
  const inherited = useContext(DocumentColumnContext);
  const [settings, setSettings] = useState(defaultDocumentColumns);
  const columns = nested ? inherited : settings;
  const heading = useContext(DocumentListHeading);
  function undoFor(key: string) {
    return draft?.removals?.includes(key) && draft.undoRemoval ? () => draft.undoRemoval?.(key) : undefined;
  }
  const draftFiles = draft?.files ?? [];
  const [dropRow, setDropRow] = useState<string>();
  const extras = [...extraFolders.map((folder) => ({ author: 'Система', ...folder })), ...(draft?.draftFolders ?? [])];
  const hasEntries = !!(folders.length || extras.length || files.length || draftFiles.length);
  const localPicker = useRef<UploadPicker>(null);
  if (nested && !loading && !hasEntries) return null;

  const picker = uploadPicker ?? localPicker;
  const draftUpload = allowDraftDrop ? draft?.uploadTo : undefined;
  const current = allowDropAtCurrentFolder
    ? uploadTo?.() ?? draftUpload?.(draftFolderId, breadcrumbs?.at(-1)?.title)
    : undefined;
  const rows: {
    treeKey?: string;
    folder: FolderItem;
    open?: () => void;
    children?: () => React.ReactNode;
    initiallyExpanded?: boolean;
    changes?: ExtraDocumentFolder['changes'];
    undo?: () => void;
    download?(): void;
    system: boolean;
    editAccess?(): void;
    uploadTarget?: DocumentUploadTarget;
  }[] = [
    ...extras.map((folder) => ({
      folder,
      treeKey: folder.treeKey,
      open: folder.open,
      children: folder.children != null ? () => folder.children : undefined,
      initiallyExpanded: folder.initiallyExpanded,
      changes: folder.changes,
      download: folder.download,
      system: true,
      editAccess: folder.editAccess,
      uploadTarget: draft && !allowDraftDrop ? undefined : folder.uploadTarget,
    })),
    ...folders.map((folder) => ({
      folder,
      treeKey: folderNavigation?.treeKey?.(folder),
      open: setFolderId && (() => setFolderId(folder.id)),
      children: folderNavigation?.renderChildren && (() => folderNavigation.renderChildren?.(folder)),
      initiallyExpanded: folderNavigation?.initiallyExpanded?.(folder),
      changes: draft?.folderChanges?.(folder.id),
      undo: undoFor(`folder:${folder.id}`),
      download: downloadFolder && (() => downloadFolder(folder)),
      system: false,
      uploadTarget:
        folder.canWrite !== false
          ? uploadTo?.(folder) ?? (draftFolderId !== undefined ? draftUpload?.(folder.id, folder.title) : undefined)
          : undefined,
    })),
  ];

  function sorted<T extends FolderItem>(items: T[]) {
    return columns.sort ? [...items].sort((a, b) => compareDocuments(a, b, columns)) : items;
  }
  // Индекс строки определяет папку назначения при перетаскивании.
  if (columns.sort) rows.sort((a, b) => compareDocuments(a.folder, b.folder, columns));

  function destination(target: EventTarget) {
    const row = target instanceof Element ? target.closest<HTMLElement>('[data-document-drop-row]') : null;
    const targetRow = row ? rows[Number(row.dataset.documentDropRow)] : undefined;
    if (targetRow?.undo) return { folder: targetRow.folder, uploadTarget: undefined };
    return targetRow ?? { uploadTarget: current, folder: undefined };
  }

  return (
    <DocumentColumnContext.Provider value={columns}>
      {!uploadPicker && (current || rows.some((row) => row.uploadTarget)) && (
        <DocumentUploadPicker key={String(folderId)} ref={picker} />
      )}
      <Dropdown trigger={current ? ['contextMenu'] : []} menu={{ items: current ? uploadMenu(picker, current) : [] }}>
        <section
          className={`process-documents-list${fileLocations ? ' process-documents-list-search' : ''}${
            dropRow === 'current' ? ' process-documents-list-dragging' : ''
          }`}
          aria-label="Список документов"
          onContextMenu={(event) => event.stopPropagation()}
          onDragOver={(event) => {
            if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.stopPropagation();
            const { folder, uploadTarget } = destination(event.target);
            const allowed = !!uploadTarget;
            event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
            setDropRow(!allowed ? undefined : folder ? `folder-${folder.id}` : 'current');
          }}
          onDragLeave={
            dropRow
              ? (event) => {
                  if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
                    setDropRow(undefined);
                  }
                }
              : undefined
          }
          onDrop={(event) => {
            if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
            if (!event.dataTransfer.types.includes('Files') && !event.dataTransfer.files.length) return;
            event.preventDefault();
            event.stopPropagation();
            setDropRow(undefined);
            const { uploadTarget } = destination(event.target);
            if (uploadTarget) return picker.current?.drop(uploadTarget, event.dataTransfer);
          }}
        >
          {(draft || heading) && !nested && (
            <div className="process-documents-form-controls">
              {heading}
              {draft?.controls({
                folderId: draftFolderId,
                folderTitle: draftFolderId != null ? breadcrumbs?.at(-1)?.title : undefined,
                canUpload: allowDraftDrop && allowDropAtCurrentFolder,
              })}
            </div>
          )}
          <div className="process-documents-list-rows" role="group" tabIndex={0} aria-label="Содержимое папки">
            {!nested && !fileLocations && hasEntries && <DocumentColumnHeader change={setSettings} />}
            {loading && !hasEntries ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}>
                <Spin indicator={<LoadingOutlined spin />} />
              </div>
            ) : null}
            {!catalog && !loading && !hasEntries && !hasOtherEntries ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyDescription} />
            ) : null}
            {sorted(files).map((file) =>
              renderFile(
                file,
                {
                  shareFile,
                  previewFile,
                  renameFile,
                  deleteFile,
                  deleteDisabled,
                  downloadFile,
                  fileLocations,
                  fileKey,
                },
                { undo: undoFor(`${draft?.removalField ?? 'file'}:${file.id}`) },
              ),
            )}
            {draftFiles.length > 0 && (
              <div role="list" aria-label="Файлы, ожидающие сохранения">
                {sorted(draftFiles).map((file) => (
                  <div role="listitem" key={file.id}>
                    {renderFile(
                      file,
                      { renameFile: draft?.renameFile, deleteFile: draft?.deleteFile },
                      { draft: true },
                    )}
                  </div>
                ))}
              </div>
            )}
            {rows.map(
              (
                {
                  folder,
                  treeKey,
                  system,
                  open,
                  download,
                  editAccess: editVirtualAccess,
                  uploadTarget,
                  children,
                  initiallyExpanded,
                  changes,
                  undo,
                },
                index,
              ) => {
                const canUseActions = !system && !folderNavigation?.hideActions?.(folder);
                return (
                  <DocumentFolderRow
                    key={treeKey ?? `${system ? 'virtual' : 'folder'}-${folder.id}`}
                    item={folder}
                    index={index}
                    isDropTarget={dropRow === `folder-${folder.id}`}
                    open={open}
                    renderChildren={children}
                    initiallyExpanded={initiallyExpanded}
                    changes={changes}
                    undo={undo}
                    actions={{
                      download,
                      upload: uploadTarget && uploadMenu(picker, uploadTarget),
                      rename:
                        canUseActions && renameFolder && folder.canRename !== false
                          ? () => renameFolder(folder)
                          : undefined,
                      editAccess: !system && editAccess ? () => editAccess(folder) : editVirtualAccess,
                      deleteDisabled: !!changes?.drafts || !!changes?.nameConflict,
                      remove:
                        canUseActions && deleteFolder && folder.canDelete !== false
                          ? () => deleteFolder(folder)
                          : undefined,
                    }}
                    location={fileLocations?.folderLabel?.(folder)}
                  />
                );
              },
            )}
          </div>
          {!nested && draft?.footer}
        </section>
      </Dropdown>
    </DocumentColumnContext.Provider>
  );
}
