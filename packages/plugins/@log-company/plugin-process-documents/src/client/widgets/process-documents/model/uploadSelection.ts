/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { SelectedDocument } from '../../../entities/process-document';
import {
  MAX_DOCUMENT_UPLOAD_ENTRIES as maxEntries,
  MAX_DOCUMENT_UPLOAD_PATH_SEGMENTS as maxDepth,
} from '../../../../contracts/processDocuments';

export type UploadSelection = { files: SelectedDocument[]; emptyFolders: string[] };

export interface DocumentUploadTarget {
  destination?: string;
  upload: (selection: () => Promise<UploadSelection>) => Promise<void | boolean>;
  createFolder?: () => void;
  existingFolders?: () => Promise<readonly string[]>;
}

export interface UploadNode {
  key: string;
  title: string;
  size?: number;
  children?: UploadNode[];
}

export function previewUpload({ files, emptyFolders }: UploadSelection) {
  if (files.length + emptyFolders.length > maxEntries)
    throw new Error(`Можно загрузить не более ${maxEntries} файлов и папок за раз.`);
  const roots: UploadNode[] = [];
  const folders = new Map<string, UploadNode[]>();
  function add(name: string, size?: number) {
    const parts = name.split('/');
    if (parts.length > maxDepth) throw new Error('Слишком глубокая вложенность папок.');
    let children = roots;
    let key = '';
    for (const [index, title] of parts.entries()) {
      if (!title.trim() || title === '.' || title === '..' || title.includes('\\') || title.length > 200)
        throw new Error('Недопустимое имя файла или папки.');
      key += '/' + title;
      if (size !== undefined && index === parts.length - 1) {
        children.push({ key, title, size });
        continue;
      }
      let next = folders.get(key);
      if (!next) {
        next = [];
        children.push({ key, title, children: next });
        folders.set(key, next);
      }
      children = next;
    }
  }
  for (const { name, file } of files) add(name, file.size);
  for (const folder of emptyFolders) add(folder);
  return { roots, size: files.reduce((total, { file }) => total + file.size, 0) };
}

export function formatSize(value?: number) {
  const size = Number(value || 0);
  if (size < 1024) return `${size} Б`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} КБ`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} МБ`;
  return `${(size / 1024 / 1024 / 1024).toFixed(1)} ГБ`;
}
