/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DriveEntry, DriveFolder } from '../../../application/DocumentDrive';
import { isDocumentNameSegment, windowsName, uniqueWindowsName } from '../../../domain/documents/DocumentName';

export class DavError extends Error {
  constructor(readonly status: number) {
    super('Ошибка доступа к сетевому диску');
  }
}

export function drivePath(uri: string): string[] {
  if (uri === '/') return [];
  if (!uri.startsWith('/') || uri.includes('?') || uri.includes('#') || uri.length > 8192) throw new DavError(400);
  const parts = uri.slice(1).replace(/\/$/, '').split('/');
  if (parts.length > 216) throw new DavError(414);
  return parts.map((part) => {
    let name: string;
    try {
      name = decodeURIComponent(part).normalize('NFC');
    } catch {
      throw new DavError(400);
    }
    if (!isDocumentNameSegment(name) || windowsName(name) !== name) throw new DavError(400);
    return name;
  });
}

export function driveNames(entries: DriveEntry[]) {
  const names = new Map<string, number>();
  return entries.map((entry) => {
    const name = uniqueWindowsName(entry.title, entry.kind === 'file', names);
    if (entry.kind === 'file' && entry.replace && entry.replace.title !== name) {
      return { name, entry: { ...entry, replace: undefined } };
    }
    return { name, entry };
  });
}

export async function locate(root: DriveFolder, parts: string[]) {
  let current: DriveEntry = root;
  const path: string[] = [];
  for (const [index, name] of parts.entries()) {
    if (current.kind !== 'folder') throw new DavError(404);
    const listing = await current.list();
    const siblings = driveNames(listing.entries);
    const match = siblings.find((row) => row.name.toLowerCase() === name.toLowerCase());
    if (index === parts.length - 1) {
      return { path: [...path, match?.name ?? name], entry: match?.entry, parent: listing.destination, siblings };
    }
    if (!match) throw new DavError(404);
    path.push(match.name);
    current = match.entry;
  }
  return { path, entry: root, siblings: [] };
}

export function href(path: string[], entry: DriveEntry) {
  return '/' + path.map(encodeURIComponent).join('/') + (path.length && entry.kind === 'folder' ? '/' : '');
}
