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
  contractAreaId,
  documentPatternKey,
  shipmentDepartmentFolders,
  type DocumentPatternOwner,
} from '../../../contracts/processDocuments';
import type { DocumentScope } from './DocumentScope';
export { normalizeFolderPatternTitle } from '../../../contracts/processDocuments';

export function folderPatternOwner(scope: DocumentScope) {
  if (scope.mode === 'draft') return 'shipment';
  if (scope.mode !== 'company') return scope.mode;
  if (contractAreaId(scope.companyArea)) return 'contract';
  return scope.companyArea === 'company' || scope.companyArea === 'permits' ? scope.companyArea : 'corporate';
}

export function folderPatternKey(scope: DocumentScope, titles: readonly string[]): string {
  return documentPatternKey(folderPatternOwner(scope), titles);
}

// Only these paths have a stable identity even before the first corresponding folder is created.
export const standardFolderPatterns: { owner: DocumentPatternOwner; path: string[] }[] = [
  { owner: 'company', path: [companyRequestFolderTitle] },
  { owner: 'company', path: [companyRequestFolderTitle, companyRequestFolderTypes.our_companies] },
  ...shipmentDepartmentFolders.map((title) => ({ owner: 'shipment' as const, path: [title] })),
];
