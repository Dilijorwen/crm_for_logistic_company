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
  onClose,
}: {
  api: ProcessDocumentsApi;
  requestScope: DocumentRequestScope | null;
  navigation: ScopedFolderNavigation;
  accessFolder: DocumentFolderDto;
  onClose: () => void;
}) {
  const catalog = useContext(DocumentCatalogContext);
  const reportChange = catalog?.onDocumentsChanged;
  const { listing, rootLabel, folderBreadcrumbs, emptyTrail, openFolder, isCargoOrder } = navigation;
  const { breadcrumbs, folderId, load } = listing;
  const accessPath = [
    ...(catalog?.path ?? [rootLabel]),
    ...(isCargoOrder ? folderBreadcrumbs : breadcrumbs).map(({ title }) => title),
    ...(String(accessFolder.id) === String(folderId) ? [] : [accessFolder.title]),
  ].join(' / ');
  return (
    <DocumentFolderAccessDialog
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
      onClose={onClose}
      onSave={async (grants) => {
        if (requestScope && accessFolder.id === `virtual-folder:${companyRequestFolderTypes.our_companies}`) {
          const parent = await api.ensureRequestFolder(requestScope, folderId, emptyTrail);
          const id = await api.ensureRequestFolder(requestScope, parent, [companyRequestFolderTypes.our_companies]);
          if (id === null) throw new Error('Папка не найдена.');
          await api.setFolderAccess(id, grants, null);
          reportChange?.();
          if (emptyTrail.length) openFolder(parent);
          else await load();
        } else {
          await api.setFolderAccess(accessFolder.id, grants, accessFolder.grants ?? null);
          reportChange?.();
          await load();
        }
        catalog?.onAccessChanged?.();
        onClose();
      }}
    />
  );
}
