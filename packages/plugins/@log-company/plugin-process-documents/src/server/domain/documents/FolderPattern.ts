/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { contractAreaId } from '../../../contracts/processDocuments';
import type { DocumentScope } from './DocumentScope';

export function folderPatternOwner(scope: DocumentScope) {
  if (scope.mode === 'draft') return 'shipment';
  if (scope.mode !== 'company') return scope.mode;
  if (contractAreaId(scope.companyArea)) return 'contract';
  return scope.companyArea === 'company' || scope.companyArea === 'permits' ? scope.companyArea : 'corporate';
}

export function normalizeFolderPatternTitle(title: string): string {
  return title.trim().normalize('NFC').toLowerCase();
}

export function folderPatternKey(scope: DocumentScope, titles: readonly string[]): string {
  return JSON.stringify([folderPatternOwner(scope), ...titles.map(normalizeFolderPatternTitle)]);
}
