/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createContext } from 'react';
import type { CatalogFolder } from '../../../../contracts/documentCatalog';

export const DocumentCatalogContext = createContext<{
  path: readonly string[];
  sizes?: Record<string, number>;
  downloadFolder?: (...keys: string[]) => void;
  manageAccess: boolean;
  onDocumentsChanged?: () => void;
  onAccessChanged?: () => void;
  filesRevision?: number;
  initialNodeKey?: string;
  initialRowId?: string;
  initialGroups?: CatalogFolder[];
  initialFolderIds?: readonly string[];
  toolbarTarget?: HTMLElement | null;
} | null>(null);
