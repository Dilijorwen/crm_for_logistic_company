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
  isCompanyRequestFolder,
  shipmentDepartmentFolders,
  type CompanyRequestFolderName,
  type DocumentIdentifier,
  type DocumentRequestScope,
} from '../../../../contracts/processDocuments';

export function virtualFolderKey(name: CompanyRequestFolderName) {
  return name === companyRequestFolderTitle ? 'virtual:requests' : 'virtual:corporate';
}

export function scopeArchivePath(scope: DocumentRequestScope | null): string[] | undefined {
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

export function scopedFolderPolicy(requestScope: DocumentRequestScope | null, rootFolderId: DocumentIdentifier | null) {
  const isSavedCustoms =
    requestScope?.shipmentId != null ||
    (requestScope !== null && 'runId' in requestScope && requestScope.runId != null);
  const isCompanyFolder = requestScope && 'companyArea' in requestScope && requestScope.companyArea === 'company';
  function isManagedFolder(folder: { title: string }, parents: readonly { title: string }[]) {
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
  return { isSavedCustoms, isCompanyFolder, isManagedFolder };
}
