/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { useCallback, useEffect, useRef } from 'react';
import { type DocumentsCatalogApi, getDocumentErrorText } from '../../../entities/process-document';
import {
  catalogNodeKey,
  type CatalogFolder,
  type CatalogNode,
  type CatalogSearchHit,
} from '../../../../contracts/documentCatalog';

export interface CatalogSearchLocation {
  path: CatalogNode[];
  folderId?: string;
  revision: number;
}

export async function searchLocation(api: DocumentsCatalogApi, root: CatalogNode, file: CatalogSearchHit) {
  const index = file.nodes.findIndex((entry) => catalogNodeKey(entry) === catalogNodeKey(root));
  if (index < 0) throw new Error('Папка не относится к текущему разделу.');
  const trail = file.nodes.slice(index + 1);
  let groups: CatalogFolder[] | undefined;
  for (const [position, entry] of trail.entries()) {
    if (entry.type !== 'runGroup' && entry.type !== 'permitGroup' && entry.type !== 'processGroup') continue;
    groups ??=
      entry.type === 'processGroup'
        ? await api.folders('processes')
        : await api.folders(entry.type === 'runGroup' ? 'runs' : 'permits', entry.company.id);
    const folder = groups.find(({ id }) => id === entry.folder.id);
    if (!folder) throw new Error('Папка была перемещена или недоступна.');
    trail[position] = { ...entry, folder };
    groups = folder.children ?? [];
  }
  return { path: [root, ...trail], folderId: file.folders.at(-1)?.id };
}

export function useCatalogSearchNavigation(api: DocumentsCatalogApi, onError: (text: string) => void) {
  const revision = useRef(0);
  const cancel = useCallback(() => {
    revision.current++;
  }, []);
  useEffect(() => cancel, [cancel]);

  async function open(root: CatalogNode, file: CatalogSearchHit, visit: (location: CatalogSearchLocation) => void) {
    const request = ++revision.current;
    try {
      const location = await searchLocation(api, root, file);
      if (request === revision.current) visit({ ...location, revision: request });
    } catch (reason) {
      if (request === revision.current) onError(getDocumentErrorText(reason, 'Не удалось открыть папку.'));
    }
  }

  return { open, cancel };
}
