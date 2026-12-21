/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ContextType } from 'react';
import {
  useDocumentsList,
  type DocumentFolderDto as FolderItem,
  type ProcessDocumentsApi,
} from '../../../entities/process-document';
import {
  companyRequestFolderTitle,
  companyRequestFolderTypes,
  type CompanyRequestFolderName,
  type DocumentIdentifier,
  type DocumentRequestScope,
} from '../../../../contracts/processDocuments';
import type { DocumentCatalogContext } from '../ui/DocumentCatalogContext';
import { scopedFolderPolicy, scopeArchivePath, virtualFolderKey } from './scopedDocumentFolders';
import type { FolderGesture } from './useFolderBack';
import { useShipmentCargoFolders } from './useShipmentCargoFolders';

export interface OrderParentFolders {
  root: () => void;
  back: () => void;
  cargoId: DocumentIdentifier;
  shipmentId: DocumentIdentifier;
  orderId: string;
  orderTitle: string;
  gesture: FolderGesture;
}

const noVirtualFolders: CompanyRequestFolderName[] = [];

export function useScopedFolderNavigation({
  api,
  requestScope,
  title,
  rootFolderId,
  parentFolders,
  showRequestFolders,
  catalog,
  openArchive,
}: {
  api: ProcessDocumentsApi;
  requestScope: DocumentRequestScope | null;
  title?: string;
  rootFolderId: DocumentIdentifier | null;
  parentFolders?: OrderParentFolders;
  showRequestFolders: boolean;
  catalog: ContextType<typeof DocumentCatalogContext>;
  openArchive: (path: string[]) => void;
}) {
  const gesture: FolderGesture = useRef();
  const listing = useDocumentsList(
    api,
    requestScope,
    rootFolderId,
    parentFolders ? null : catalog?.initialFolderId ?? rootFolderId,
  );
  const {
    currentFolder,
    breadcrumbs,
    loading,
    error,
    forbidden,
    folderId,
    rootTitle,
    rootPath,
    setFolderId,
    virtualFolderWrite,
    emptyRequestFolders,
  } = listing;
  const ownerKey = JSON.stringify([requestScope, rootFolderId]);
  const [location, setLocation] = useState<{ ownerKey: string; trail: CompanyRequestFolderName[] }>();
  const emptyTrail = location?.ownerKey === ownerKey ? location.trail : noVirtualFolders;
  useEffect(() => setLocation(undefined), [ownerKey]);
  const isVirtual = emptyTrail.length > 0;
  const atRoot = folderId === rootFolderId && !isVirtual;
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
  const openFolder = useCallback(
    (id: FolderItem['id'] | null) => {
      setLocation(undefined);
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
      ...emptyTrail.map((title, index) => ({
        title,
        open: () => setLocation({ ownerKey, trail: emptyTrail.slice(0, index + 1) }),
      })),
    ],
    [breadcrumbs, emptyTrail, openFolder, parentFolders, ownerKey],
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
  const rootLabel = title ?? rootTitle ?? 'Документы';
  const path = [...(catalog?.path ?? [rootLabel]), ...folderBreadcrumbs.map((crumb) => crumb.title)];
  const scopePath = parentFolders ? ['shipment:' + parentFolders.shipmentId] : scopeArchivePath(requestScope);
  const downloadFolder =
    catalog?.downloadFolder ?? (scopePath && ((...keys: string[]) => openArchive([...scopePath, ...keys])));
  function download(key: string) {
    downloadFolder?.(
      ...(parentFolders ? ['folder:' + parentFolders.cargoId, 'order:' + parentFolders.orderId] : []),
      ...(rootPath ?? []),
      ...breadcrumbs.map(({ id }) => 'folder:' + id),
      ...emptyTrail.map(virtualFolderKey),
      key,
    );
  }

  return {
    ...scopedFolderPolicy(requestScope, rootFolderId),
    isCargoOrder: !!parentFolders,
    ownerKey,
    listing,
    cargo,
    cargoScope,
    orderParents,
    atRoot,
    isVirtual,
    emptyTrail,
    virtualNames,
    folderBreadcrumbs,
    path,
    rootLabel,
    gesture: parentFolders?.gesture ?? gesture,
    back: catalog || !folderBreadcrumbs.length ? undefined : folderBreadcrumbs.at(-2)?.open ?? (() => openFolder(null)),
    root: parentFolders?.root ?? (() => openFolder(null)),
    openFolder,
    openVirtual: (name: CompanyRequestFolderName) => setLocation({ ownerKey, trail: [...emptyTrail, name] }),
    download: downloadFolder ? download : undefined,
  };
}

export type ScopedFolderNavigation = ReturnType<typeof useScopedFolderNavigation>;
