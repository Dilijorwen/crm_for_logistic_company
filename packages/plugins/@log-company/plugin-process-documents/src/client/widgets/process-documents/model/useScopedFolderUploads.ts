/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  type CompanyRequestFolderName,
  type DocumentFolderDto,
} from '../../../../contracts/processDocuments';
import { useFolderWrites } from './useFolderWrites';
import type { ScopedFolderNavigation } from './useScopedFolderNavigation';

type UploadOptions = Pick<
  Parameters<typeof useFolderWrites>[0],
  'api' | 'scope' | 'isCatalog' | 'openDialog' | 'showError' | 'onDocumentsChanged'
> & {
  navigation: ScopedFolderNavigation;
  extraFolders: readonly { title: string }[];
  readOnly: boolean;
  allowUpload: boolean;
  uploadInsideFoldersOnly: boolean;
};

export function useScopedFolderUploads({
  navigation,
  extraFolders,
  readOnly,
  allowUpload,
  uploadInsideFoldersOnly,
  ...options
}: UploadOptions) {
  const { listing, path, virtualNames, atRoot, isSavedCustoms } = navigation;
  const { folderId, canWrite, error, loading, storageIssue, virtualFolderWrite, load } = listing;
  const writes = useFolderWrites({
    ...options,
    folderId,
    refreshFolder: load,
  });
  const canWriteAtLocation = !uploadInsideFoldersOnly || !atRoot;
  const canWriteVirtual = (name: CompanyRequestFolderName) => !virtualFolderWrite || virtualFolderWrite[name] === true;
  const allowDraftDrop = !readOnly && !loading && canWrite;
  const canDrop = allowUpload && allowDraftDrop;
  const canUpload = canDrop && canWriteAtLocation;
  const uploadDenied =
    (isSavedCustoms || !!options.scope?.draftToken) &&
    canWriteAtLocation &&
    !readOnly &&
    !loading &&
    !error &&
    !storageIssue &&
    !canWrite;

  const reserved = [...virtualNames, ...(atRoot ? extraFolders.map(({ title }) => title) : [])];
  const currentTarget = writes.target(path.join(' / '), undefined, undefined, reserved);
  function uploadTo(folder?: DocumentFolderDto) {
    return folder ? writes.target([...path, folder.title].join(' / '), folder.id) : currentTarget;
  }

  function virtualTarget(trail: readonly CompanyRequestFolderName[]) {
    if (!canDrop || writes.busy || !trail.every(canWriteVirtual)) return;
    const name = trail.at(-1);
    const children = name === companyRequestFolderTitle ? [companyRequestFolderTypes.our_companies] : [];
    return writes.target([...path, ...trail].join(' / '), undefined, trail, children);
  }

  return {
    busy: writes.busy,
    createdFolder: writes.createdFolder,
    destinationKey: writes.destinationKey,
    currentTarget,
    canUpload,
    uploadDenied,
    showUpload: allowUpload && canWriteAtLocation && !readOnly,
    showDeniedUpload: allowUpload && uploadDenied,
    showPicker: canDrop || writes.busy,
    allowDropAtCurrentFolder: canWriteAtLocation,
    uploadTo: canDrop && !writes.busy ? uploadTo : undefined,
    virtualTarget,
    draftFolderId: atRoot ? null : folderId,
    allowDraftDrop,
  };
}

export type ScopedFolderUploads = ReturnType<typeof useScopedFolderUploads>;
