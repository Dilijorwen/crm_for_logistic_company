/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { DriveEntry, DriveFolder } from '../../../application/DocumentDrive';
import { isDocumentNameSegment } from '../../../domain/documents/DocumentName';

export class DavError extends Error {
  constructor(readonly status: number) {
    super('Ошибка доступа к сетевому диску');
  }
}

function windowsName(title: string): string {
  let opening = true;
  const name = title
    .normalize('NFC')
    .replace(/"/g, () => {
      opening = !opening;
      return opening ? '»' : '«';
    })
    .replace(/[<>:/\\|?*]|\p{Cc}/gu, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (!name) return '_';
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) ? '_' + name : name;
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
  const names = new Set<string>();
  return entries.map((entry) => {
    const title = windowsName(entry.title);
    const dot = entry.kind === 'file' ? title.lastIndexOf('.') : -1;
    const extension = dot > 0 && title.length - dot < 20 ? title.slice(dot) : '';
    const base = title.slice(0, title.length - extension.length);
    let name: string;
    let index = 1;
    do {
      const suffix = (index === 1 ? '' : ' (' + index + ')') + extension;
      name =
        base
          .slice(0, 200 - suffix.length)
          .replace(/[\uD800-\uDBFF]$/, '')
          .replace(/[. ]+$/, '') + suffix;
      index++;
    } while (names.has(name.toLowerCase()));
    names.add(name.toLowerCase());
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
