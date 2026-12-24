/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useContext } from 'react';
import {
  companyRequestFolderTypes,
  type CompanyRequestFolderName,
  type DocumentFolderDto,
  type DocumentRequestScope,
} from '../../../../contracts/processDocuments';
import type { ProcessDocumentsApi } from '../../../entities/process-document';
import type { ScopedFolderNavigation } from '../model/useScopedFolderNavigation';
import { DocumentCatalogContext } from './DocumentCatalogContext';
import { DocumentFolderAccessDialog } from './DocumentFolderAccessDialog';

export function ScopedFolderAccess({
  api,
  requestScope,
  navigation,
  accessFolder,
  virtualParents = [],
  onChanged,
  onClose,
}: {
  api: ProcessDocumentsApi;
  requestScope: DocumentRequestScope | null;
  navigation: ScopedFolderNavigation;
  accessFolder: DocumentFolderDto;
  virtualParents?: CompanyRequestFolderName[];
  onChanged: () => void;
  onClose: () => void;
}) {
  const catalog = useContext(DocumentCatalogContext);
  const { listing, path } = navigation;
  const { folderId, load } = listing;
  const accessPath = [
    ...path,
    ...virtualParents,
    ...(String(accessFolder.id) === String(folderId) ? [] : [accessFolder.title]),
  ].join(' / ');
  return (
    <DocumentFolderAccessDialog
      scope={requestScope ?? undefined}
      onPatternSaved={async () => {
        catalog?.onAccessChanged?.();
        onChanged();
        await load();
      }}
      folder={accessFolder}
      api={api}
      companyId={requestScope && 'companyId' in requestScope ? requestScope.companyId : undefined}
      virtualParentId={String(accessFolder.id).startsWith('virtual-folder:') ? folderId : undefined}
      path={accessPath}
      onClose={onClose}
      onSave={async (grants) => {
        if (requestScope && accessFolder.id === `virtual-folder:${companyRequestFolderTypes.our_companies}`) {
          const parent = await api.ensureRequestFolder(requestScope, folderId, virtualParents);
          const id = await api.ensureRequestFolder(requestScope, parent, [companyRequestFolderTypes.our_companies]);
          if (id === null) throw new Error('Папка не найдена.');
          await api.setFolderAccess(id, grants, null);
        } else {
          await api.setFolderAccess(accessFolder.id, grants, accessFolder.grants ?? null);
        }
        onChanged();
        await load();
        catalog?.onAccessChanged?.();
        onClose();
      }}
    />
  );
}
