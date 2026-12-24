/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { message } from 'antd';
import {
  getDocumentErrorText,
  type DocumentFolderDto,
  type ProcessDocumentDto,
  type ProcessDocumentsApi,
} from '../../../entities/process-document';
import { openDocumentRenameDialog } from './DocumentBrowser';

type DocumentModal = Parameters<typeof openDocumentRenameDialog>[0];

export function fileEditActions(
  modal: DocumentModal,
  callbacks: {
    rename: (file: ProcessDocumentDto, name: string) => Promise<void>;
    remove: (file: ProcessDocumentDto) => Promise<void>;
    deleteMessage: string;
  },
) {
  function renameFile(file: ProcessDocumentDto) {
    openDocumentRenameDialog(modal, 'file', file.title, file.original_filename, (name) => callbacks.rename(file, name));
  }

  function deleteFile(file: ProcessDocumentDto) {
    modal.confirm({
      title: `Удалить файл «${file.title}»?`,
      content: callbacks.deleteMessage,
      okText: 'Удалить',
      okButtonProps: { danger: true },
      cancelText: 'Отмена',
      onOk: () => callbacks.remove(file),
    });
  }

  return { renameFile, deleteFile };
}

export function scopedEditActions({
  modal,
  api,
  draftToken,
  onChange,
  closePreview,
  stageRemoval,
  reload,
}: {
  modal: DocumentModal;
  api: Pick<ProcessDocumentsApi, 'renameEntry' | 'deleteFile' | 'deleteFolder' | 'folderDeleteSummary'>;
  draftToken?: string;
  onChange?: () => void;
  closePreview: () => void;
  stageRemoval?: (kind: 'file' | 'folder', id: DocumentFolderDto['id'], deletionVersion?: string) => void;
  reload: () => Promise<void>;
}) {
  async function rename(kind: 'file' | 'folder', id: DocumentFolderDto['id'], name: string) {
    try {
      await api.renameEntry(kind, id, name, draftToken);
      onChange?.();
      if (kind === 'file') closePreview();
      await reload();
    } catch (reason) {
      message.error(getDocumentErrorText(reason, 'Не удалось сохранить имя.'));
      throw reason;
    }
  }

  async function remove(kind: 'file' | 'folder', id: DocumentFolderDto['id'], deletionVersion?: string) {
    try {
      if (stageRemoval) {
        stageRemoval(kind, id, deletionVersion);
        closePreview();
        return;
      }
      if (kind === 'file') await api.deleteFile(id, draftToken, deletionVersion);
      else await api.deleteFolder(id, draftToken, deletionVersion);
      closePreview();
      onChange?.();
      await reload();
    } catch (reason) {
      message.error(getDocumentErrorText(reason, 'Не удалось удалить документ.'));
    }
  }

  function renameFolder(folder: DocumentFolderDto) {
    openDocumentRenameDialog(modal, 'folder', folder.title, undefined, (name) => rename('folder', folder.id, name));
  }

  async function deleteFolder(folder: DocumentFolderDto) {
    try {
      const summary = await api.folderDeleteSummary(folder.id, draftToken);
      const title = summary.title ?? folder.title;
      modal.confirm({
        title: `Удалить папку «${title}»?`,
        content: `Будут удалены папка «${title}», ${summary.folders || 0} вложенных папок и ${
          summary.files || 0
        } файлов. ${
          stageRemoval
            ? 'Папка и файлы будут удалены только после сохранения карточки.'
            : 'Все файлы будут безвозвратно удалены из хранилища.'
        }`,
        okText: 'Удалить папку',
        okButtonProps: { danger: true },
        cancelText: 'Отмена',
        onOk: () => remove('folder', folder.id, summary.deletionVersion),
      });
    } catch (error) {
      message.error(getDocumentErrorText(error, 'Не удалось подготовить удаление папки'));
    }
  }

  return {
    ...fileEditActions(modal, {
      rename: (file, name) => rename('file', file.id, name),
      remove: (file) => remove('file', file.id, file.deletionVersion),
      deleteMessage: stageRemoval
        ? 'Файл будет удалён только после сохранения карточки. Если отменить изменения, файл останется.'
        : 'Файл будет безвозвратно удалён из CRM и хранилища. Восстановить его будет невозможно.',
    }),
    renameFolder,
    deleteFolder,
  };
}
