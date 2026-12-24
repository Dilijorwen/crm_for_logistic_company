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
import { FileOutlined, FolderOutlined, FolderOpenOutlined, LoadingOutlined } from '@ant-design/icons';
import { Button, Dropdown, Empty, Modal, Spin, message } from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import type {
  DocumentFolderDto as FolderItem,
  DocumentRequestScope,
  ProcessDocumentDto,
  DocumentsListResponse,
} from '../../../entities/process-document';
import { ProcessDocumentsApi, useDocumentsList } from '../../../entities/process-document';
import { useFolderWrites } from '../model/useFolderWrites';
import type { useFormDocumentDraft } from '../model/useFormDocumentDraft';
import { formatSize, type DocumentUploadTarget } from '../model/uploadSelection';
import { DocumentBrowser, openDocumentFolderDialog } from './DocumentBrowser';
import { DocumentActionsButton, documentEntryMenu, uploadMenu } from './DocumentActionsButton';
import { DocumentUploadPicker, type UploadPicker } from './DocumentUploadPicker';
import { DocumentCatalogContext } from './DocumentCatalogContext';

export const FormDocumentListContext = createContext<{
  controls: (location: {
    folderId?: FolderItem['id'] | null;
    folderTitle?: string;
    canUpload: boolean;
  }) => React.ReactNode;
  files: ProcessDocumentDto[];
  removals?: string[];
  stageRemoval?: ReturnType<typeof useFormDocumentDraft>['stageRemoval'];
  emptyFolders?: string[];
  renameFile?: (file: ProcessDocumentDto) => void;
  deleteFile?: (file: ProcessDocumentDto) => void;
  uploadTo?: (folderId?: FolderItem['id'] | null, title?: string) => DocumentUploadTarget;
} | null>(null);

export function EmptyFormDocumentList() {
  return (
    <DocumentBrowser>
      <DocumentsList files={[]} />
    </DocumentBrowser>
  );
}

export interface ExtraDocumentFolder {
  file_size?: number;
  id: string;
  title: string;
  open(): void;
  download?(): void;
  editAccess?(): void;
  uploadScope?: DocumentRequestScope;
  uploadTarget?: DocumentUploadTarget;
}

function formatDate(value?: string | null) {
  return value ? dayjs(value).format('DD.MM.YYYY HH:mm') : '';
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
    setFolderId: (id: string | number | null) => void;
    deleteFolder?: (folder: FolderItem) => Promise<void>;
    renameFolder?: (folder: FolderItem) => void;
  };
  deleteFile?: (file: FileItem) => void;
  deleteDisabled?: boolean;
  downloadFile?: (file: FileItem) => void;
  previewFile?: (file: FileItem) => void;
  renameFile?: (file: FileItem) => void;
  uploadTo?: (folder?: FolderItem) => DocumentUploadTarget | undefined;
  uploadPicker?: React.RefObject<UploadPicker>;
  draftFolderId?: FolderItem['id'] | null;
  allowDraftDrop?: boolean;
  allowDropAtCurrentFolder?: boolean;
  hasOtherEntries?: boolean;
  extraFolders?: ExtraDocumentFolder[];
  showParentRow?: boolean;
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
  'previewFile' | 'renameFile' | 'deleteFile' | 'deleteDisabled' | 'downloadFile' | 'fileLocations' | 'fileKey'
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
    onDocumentsChanged: catalog?.onDocumentsChanged,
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

type RowEntry =
  | { kind: 'file'; item: ProcessDocumentDto }
  | {
      kind: 'folder';
      item: FolderItem;
      index: number;
      isDropTarget: boolean;
      system: boolean;
    };

function DocumentListRow(
  props: RowEntry & {
    items: NonNullable<MenuProps['items']>;
    open?: () => void;
    location?: { label: string; open: () => void };
  },
) {
  const { item, items, open, location } = props;
  const folder = props.kind === 'folder' ? props : undefined;
  const Icon = folder ? FolderOutlined : FileOutlined;
  const menu = { items };
  const row = (
    <div
      className={`process-documents-row${folder?.isDropTarget ? ' process-documents-row-drop-target' : ''}`}
      data-document-drop-row={folder?.index}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <button type="button" className="process-documents-name" onClick={open}>
        <Icon aria-hidden="true" />
        <span className="process-documents-name-text" title={item.title}>
          {item.title}
        </span>
      </button>
      {location && (
        <Button type="link" className="process-documents-file-location" onClick={location.open}>
          {location.label}
        </Button>
      )}
      <span className="process-documents-meta">
        {folder ? 'Папка' : item.title.match(/\.([^./]+)$/)?.[1].toUpperCase() ?? 'Файл'}
      </span>
      <span className="process-documents-meta process-documents-size">
        {item.file_size == null ? (folder ? '—' : '') : formatSize(item.file_size)}
      </span>
      <span className="process-documents-meta">{formatDate(item.createdAt) || (folder ? '—' : '')}</span>
      <span className="process-documents-meta">{folder?.system ? 'Система' : item.author || (folder ? '—' : '')}</span>
      <span className="process-documents-actions">
        {!!items.length && <DocumentActionsButton menu={menu} label={`Действия: ${item.title}`} />}
      </span>
    </div>
  );
  return items.length ? (
    <Dropdown menu={menu} trigger={['contextMenu']}>
      {row}
    </Dropdown>
  ) : (
    row
  );
}

function renderFile<Item extends ProcessDocumentDto>(
  file: Item,
  { previewFile, renameFile, deleteFile, deleteDisabled, downloadFile, fileLocations, fileKey }: FileActions<Item>,
) {
  const open = previewFile && (() => previewFile(file));
  const openLocation = fileLocations && (() => fileLocations.open(file));
  const items = documentEntryMenu({
    kind: 'file',
    preview: open,
    location: openLocation,
    download: downloadFile && file.canDownload !== false ? () => downloadFile(file) : undefined,
    rename: renameFile && (() => renameFile(file)),
    remove: deleteFile && (() => deleteFile(file)),
    deleteDisabled,
  });
  return (
    <DocumentListRow
      key={`file-${fileKey?.(file) ?? file.id}`}
      kind="file"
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
  previewFile,
  renameFile,
  uploadTo,
  uploadPicker,
  draftFolderId,
  allowDraftDrop = true,
  allowDropAtCurrentFolder = true,
  hasOtherEntries,
  extraFolders = [],
  showParentRow = false,
  emptyDescription = 'Папка пуста',
  fileLocations,
  fileKey,
}: DocumentsListProps<FileItem>) {
  const folders = folderNavigation?.folders ?? [];
  const { folderId, breadcrumbs, editAccess, setFolderId, downloadFolder, deleteFolder, renameFolder } =
    folderNavigation ?? {};
  const draft = useContext(FormDocumentListContext);
  const draftFiles = draft?.files ?? [];
  const draftFolders = draft?.emptyFolders ?? [];
  const [dropRow, setDropRow] = useState<string>();
  const hasEntries = !!(folders.length || extraFolders.length || files.length || draftFiles.length);
  const localPicker = useRef<UploadPicker>(null);
  const picker = uploadPicker ?? localPicker;
  const draftUpload = allowDraftDrop ? draft?.uploadTo : undefined;
  const current = allowDropAtCurrentFolder
    ? uploadTo?.() ?? draftUpload?.(draftFolderId, breadcrumbs?.at(-1)?.title)
    : undefined;
  const rows: {
    folder: FolderItem;
    open(): void;
    download?(): void;
    system: boolean;
    editAccess?(): void;
    uploadTarget?: DocumentUploadTarget;
  }[] = [
    ...extraFolders.map((folder) => ({
      folder,
      open: folder.open,
      download: folder.download,
      system: true,
      editAccess: folder.editAccess,
      uploadTarget: folder.uploadTarget,
    })),
    ...folders.map((folder) => ({
      folder,
      open: () => setFolderId?.(folder.id),
      download: downloadFolder && (() => downloadFolder(folder)),
      system: false,
      uploadTarget:
        folder.canWrite !== false
          ? uploadTo?.(folder) ?? (draftFolderId !== undefined ? draftUpload?.(folder.id, folder.title) : undefined)
          : undefined,
    })),
  ];

  function destination(target: EventTarget) {
    const row = target instanceof Element ? target.closest<HTMLElement>('[data-document-drop-row]') : null;
    return row ? rows[Number(row.dataset.documentDropRow)] : { uploadTarget: current, folder: undefined };
  }

  return (
    <>
      {!uploadPicker && (current || rows.some((row) => row.uploadTarget)) && (
        <DocumentUploadPicker key={String(folderId)} ref={picker} />
      )}
      <Dropdown trigger={current ? ['contextMenu'] : []} menu={{ items: current ? uploadMenu(picker, current) : [] }}>
        <section
          className={`process-documents-list${fileLocations ? ' process-documents-list-search' : ''}${
            dropRow === 'current' ? ' process-documents-list-dragging' : ''
          }`}
          aria-label="Список документов"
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
          {draft && (
            <div className="process-documents-form-controls">
              {draft.controls({
                folderId: draftFolderId,
                folderTitle: draftFolderId != null ? breadcrumbs?.at(-1)?.title : undefined,
                canUpload: allowDraftDrop && allowDropAtCurrentFolder,
              })}
            </div>
          )}
          <div className="process-documents-list-rows" role="group" tabIndex={0} aria-label="Содержимое папки">
            {loading && !hasEntries ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}>
                <Spin indicator={<LoadingOutlined spin />} />
              </div>
            ) : null}
            {hasEntries ? (
              <div className="process-documents-row process-documents-columns" aria-hidden="true">
                <span>Имя</span>
                {fileLocations && <span>Папка</span>}
                <span className="process-documents-meta">Тип</span>
                <span className="process-documents-meta process-documents-size">Размер</span>
                <span className="process-documents-meta">Дата создания</span>
                <span className="process-documents-meta">Кто создал</span>
                <span />
              </div>
            ) : null}
            {!loading && !hasEntries && !draftFolders.length && !hasOtherEntries ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyDescription} />
            ) : null}
            {showParentRow && folderId && (
              <div className="process-documents-row">
                <button
                  type="button"
                  className="process-documents-name"
                  onClick={() => setFolderId?.(breadcrumbs?.at(-2)?.id ?? null)}
                >
                  <FolderOpenOutlined aria-hidden="true" />
                  <span>..</span>
                </button>
              </div>
            )}
            {rows.map(({ folder, system, open, download, editAccess: editVirtualAccess, uploadTarget }, index) => {
              const canUseActions = !system && !folderNavigation?.hideActions?.(folder);
              const items = documentEntryMenu({
                kind: 'folder',
                open,
                download,
                upload: uploadTarget && uploadMenu(picker, uploadTarget),
                rename:
                  canUseActions && renameFolder && folder.canRename !== false ? () => renameFolder(folder) : undefined,
                editAccess: !system && editAccess ? () => editAccess(folder) : editVirtualAccess,
                remove:
                  canUseActions && deleteFolder && folder.canDelete !== false ? () => deleteFolder(folder) : undefined,
              });
              return (
                <DocumentListRow
                  key={`folder-${folder.id}`}
                  kind="folder"
                  item={folder}
                  index={index}
                  system={system}
                  isDropTarget={dropRow === `folder-${folder.id}`}
                  items={items}
                  open={open}
                  location={fileLocations?.folderLabel ? { label: fileLocations.folderLabel(folder), open } : undefined}
                />
              );
            })}
            {files.map((file) =>
              renderFile(file, {
                previewFile,
                renameFile,
                deleteFile,
                deleteDisabled,
                downloadFile,
                fileLocations,
                fileKey,
              }),
            )}
            {(draftFiles.length > 0 || draftFolders.length > 0) && (
              <div role="list" aria-label="Файлы, ожидающие сохранения">
                <div className="process-documents-form-hint">Ожидают сохранения</div>
                {draftFiles.map((file) => (
                  <div role="listitem" key={file.id}>
                    {renderFile(file, { renameFile: draft?.renameFile, deleteFile: draft?.deleteFile })}
                  </div>
                ))}
                {draftFolders.map((name, index) => (
                  <div className="process-documents-draft-folder" role="listitem" key={`${name}:${index}`}>
                    {name}/
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </Dropdown>
    </>
  );
}
