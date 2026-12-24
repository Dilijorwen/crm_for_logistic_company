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
  folderIds: readonly string[];
  attachmentId?: string;
  groups?: CatalogFolder[];
  revision: number;
}

export function processTrail(folders: CatalogFolder[], path: CatalogNode[]) {
  const resolved: CatalogNode[] = [];
  let groups = folders;
  for (const entry of path) {
    const parent = resolved.at(-1);
    if (entry.type === 'processGroup') {
      const folder = groups.find(({ id }) => id === entry.folder.id);
      if (!folder) break;
      resolved.push({ type: 'processGroup', folder });
      groups = folder.children ?? [];
    } else if (entry.type === 'run') {
      const run =
        parent?.type === 'processGroup' && parent.folder.items?.find(({ id }) => String(id) === String(entry.run.id));
      if (!run) break;
      resolved.push({ type: 'run', run });
    } else if (entry.type === 'shipment') {
      const cards =
        parent?.type === 'run' ? parent.run.cards : parent?.type === 'processGroup' ? parent.folder.cards : undefined;
      const shipment = cards?.find(({ id }) => String(id) === String(entry.shipment.id));
      if (!shipment) break;
      resolved.push({ type: 'shipment', shipment });
    } else break;
  }
  return resolved;
}

export async function searchLocation(api: DocumentsCatalogApi, root: CatalogNode, file: CatalogSearchHit) {
  const index = file.nodes.findIndex((entry) => catalogNodeKey(entry) === catalogNodeKey(root));
  if (index < 0) throw new Error('Папка не относится к текущему разделу.');
  const trail = file.nodes.slice(index + 1);
  const location = {
    folderId: file.folders.at(-1)?.id,
    folderIds: file.folders.map(({ id }) => id),
    attachmentId: file.target.kind === 'attachment' ? file.id : undefined,
  };
  if (root.type === 'ved') {
    const groups = await api.folders('processes');
    const resolved = processTrail(groups, trail);
    if (resolved.length !== trail.length) throw new Error('Папка была перемещена или недоступна.');
    return { ...location, path: [root, ...resolved], groups };
  }
  let roots: CatalogFolder[] | undefined;
  let groups: CatalogFolder[] | undefined;
  for (const [position, entry] of trail.entries()) {
    if (entry.type !== 'runGroup' && entry.type !== 'permitGroup') continue;
    roots ??= await api.folders(entry.type === 'runGroup' ? 'runs' : 'permits', entry.company.id);
    groups ??= roots;
    const folder = groups.find(({ id }) => id === entry.folder.id);
    if (!folder) throw new Error('Папка была перемещена или недоступна.');
    trail[position] = { ...entry, folder };
    groups = folder.children ?? [];
  }
  return { ...location, path: [root, ...trail], groups: roots };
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
