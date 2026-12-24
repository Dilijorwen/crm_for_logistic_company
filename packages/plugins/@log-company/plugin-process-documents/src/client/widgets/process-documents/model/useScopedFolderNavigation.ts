/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ContextType } from 'react';
import { useDocumentsList, type ProcessDocumentsApi } from '../../../entities/process-document';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  type CompanyRequestFolderName,
  type DocumentIdentifier,
  type DocumentRequestScope,
} from '../../../../contracts/processDocuments';
import type { DocumentCatalogContext } from '../ui/DocumentCatalogContext';
import { scopedFolderPolicy, scopeArchivePath } from './scopedDocumentFolders';
import { useShipmentCargoFolders } from './useShipmentCargoFolders';

export interface OrderParentFolders {
  cargoId: DocumentIdentifier;
  shipmentId: DocumentIdentifier;
  orderId: string;
  orderTitle: string;
}

export function useScopedFolderNavigation({
  api,
  requestScope,
  title,
  rootFolderId,
  branchFolderId,
  parentFolders,
  showRequestFolders,
  catalog,
  openArchive,
}: {
  api: ProcessDocumentsApi;
  requestScope: DocumentRequestScope | null;
  title?: string;
  rootFolderId: DocumentIdentifier | null;
  branchFolderId?: DocumentIdentifier;
  parentFolders?: OrderParentFolders;
  showRequestFolders: boolean;
  catalog: ContextType<typeof DocumentCatalogContext>;
  openArchive: (path: string[]) => void;
}) {
  const listing = useDocumentsList(api, requestScope, rootFolderId, branchFolderId ?? rootFolderId);
  const { currentFolder, breadcrumbs, error, rootTitle, rootPath, virtualFolderWrite } = listing;
  const cargo = useShipmentCargoFolders(
    requestScope?.shipmentId != null && breadcrumbs.length === 1 && currentFolder?.title === 'Карго' && !error
      ? String(requestScope.shipmentId)
      : undefined,
  );
  const rootLabel = title ?? rootTitle ?? 'Документы';
  const path = [
    ...(catalog?.path ?? [rootLabel]),
    ...(parentFolders ? ['Карго', parentFolders.orderTitle] : []),
    ...breadcrumbs.map(({ title }) => title),
  ];
  const scopePath = parentFolders ? ['shipment:' + parentFolders.shipmentId] : scopeArchivePath(requestScope);
  const downloadFolder =
    catalog?.downloadFolder ?? (scopePath && ((...keys: string[]) => openArchive([...scopePath, ...keys])));
  const archiveKeys = [...(rootPath ?? []), ...breadcrumbs.map(({ id }) => 'folder:' + id)];
  function download(...keys: string[]) {
    downloadFolder?.(
      ...(parentFolders ? ['folder:' + parentFolders.cargoId, 'order:' + parentFolders.orderId] : []),
      ...archiveKeys,
      ...keys,
    );
  }
  function virtualChildren(name: CompanyRequestFolderName) {
    return name === companyRequestFolderTitle &&
      (!virtualFolderWrite || virtualFolderWrite[companyRequestFolderTypes.our_companies] !== undefined)
      ? [companyRequestFolderTypes.our_companies]
      : [];
  }

  return {
    ...scopedFolderPolicy(requestScope, rootFolderId),
    ownerKey: JSON.stringify([requestScope, rootFolderId, branchFolderId]),
    listing,
    cargo,
    atRoot: branchFolderId == null,
    virtualNames: showRequestFolders && !error ? listing.emptyRequestFolders ?? [] : [],
    virtualChildren,
    path,
    archiveKeys,
    rootLabel,
    download: downloadFolder ? download : undefined,
  };
}

export type ScopedFolderNavigation = ReturnType<typeof useScopedFolderNavigation>;
