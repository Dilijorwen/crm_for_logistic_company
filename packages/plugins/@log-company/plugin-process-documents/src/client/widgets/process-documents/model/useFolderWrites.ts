/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useRef, useState } from 'react';
import {
  getDocumentErrorText,
  type DocumentRequestScope,
  type ProcessDocumentsApi,
} from '../../../entities/process-document';
import type { CompanyRequestFolderName, DocumentIdentifier } from '../../../../contracts/processDocuments';
import type { DocumentUploadTarget } from './uploadSelection';

export function useFolderWrites({
  api,
  scope,
  folderId = null,
  isCatalog,
  virtualPath = [],
  refreshFolder,
  onDocumentsChanged,
  openDialog,
  showError,
}: {
  api: ProcessDocumentsApi;
  scope: DocumentRequestScope | null;
  folderId?: DocumentIdentifier | null;
  isCatalog: boolean;
  virtualPath?: CompanyRequestFolderName[];
  refreshFolder: (parent: DocumentIdentifier | null) => Promise<void>;
  onDocumentsChanged?: () => void;
  openDialog: (save: (name: string) => Promise<void>) => void;
  showError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const key = JSON.stringify([scope, folderId, virtualPath]);
  const active = useRef(key);
  active.current = key;

  function target(
    destination: string,
    childId?: DocumentIdentifier,
    virtualChild?: CompanyRequestFolderName,
    reserved: readonly string[] = [],
  ): DocumentUploadTarget | undefined {
    if (!scope) return;
    const owner = scope;
    async function write(save: (id: DocumentIdentifier | null) => Promise<unknown>) {
      if (pending.current || active.current !== key) return false;
      pending.current = true;
      setBusy(true);
      try {
        const parent = await api.ensureRequestFolder(owner, folderId, virtualPath);
        const id = virtualChild ? await api.ensureRequestFolder(owner, parent, [virtualChild]) : childId ?? parent;
        await save(id);
        onDocumentsChanged?.();
        if (active.current === key) await refreshFolder(parent);
        return true;
      } finally {
        pending.current = false;
        setBusy(false);
      }
    }
    async function existingFolders() {
      if (virtualPath.length || virtualChild) return reserved;
      const { folders, emptyRequestFolders, permissions } = await api.list(owner, childId ?? folderId);
      if (!permissions.canWrite) throw new Error('В эту папку нельзя загружать документы.');
      return [...reserved, ...folders.map(({ title }) => title), ...(emptyRequestFolders ?? [])];
    }
    return {
      destination,
      existingFolders: isCatalog ? existingFolders : undefined,
      async upload(select) {
        try {
          const { files, emptyFolders } = await select();
          if (!files.length && !emptyFolders.length) throw new Error('В выбранных папках нет файлов.');
          return await write((id) => api.uploadSelected(owner, id, files, emptyFolders));
        } catch (reason) {
          showError(getDocumentErrorText(reason, 'Не удалось загрузить файлы.'));
          return false;
        }
      },
      createFolder: () =>
        openDialog(async (name) => {
          try {
            await write((id) => api.createFolder(owner, id, name));
          } catch (reason) {
            showError(getDocumentErrorText(reason, 'Не удалось создать папку.'));
            throw reason;
          }
        }),
    };
  }
  return { busy, target, destinationKey: key };
}
