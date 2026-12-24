/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createContext } from 'react';

export interface CatalogFolderLocation {
  id?: string;
  isVirtual: boolean;
  isCargoOrder?: boolean;
  breadcrumbs: readonly { title: string; open(): void }[];
}

export const DocumentCatalogContext = createContext<{
  path: readonly string[];
  sizes?: Record<string, number>;
  downloadFolder?: (...keys: string[]) => void;
  manageAccess: boolean;
  onDocumentsChanged?: () => void;
  onAccessChanged?: () => void;
  initialFolderId?: string;
  onFolderLocationChange?: (location: CatalogFolderLocation) => void;
  toolbarTarget?: HTMLElement | null;
  onCompanyFolderLocationChange: (atRoot: boolean) => void;
} | null>(null);
