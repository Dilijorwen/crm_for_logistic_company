/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ProcessDocumentsError } from './DocumentErrors';
import { MAX_DOCUMENT_UPLOAD_PATH_SEGMENTS } from '../../../contracts/processDocuments';

export function isDocumentNameSegment(name: string): boolean {
  return (
    !!name &&
    name !== '.' &&
    name !== '..' &&
    name.length <= 200 &&
    ![...name].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127 || character === '/' || character === String.fromCharCode(92);
    })
  );
}

export function renamedDocumentFileTitle(title: string, originalFilename: string): string {
  const name = title.trim();
  if (!isDocumentNameSegment(name)) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_NAME', 'Укажите допустимое имя файла.');
  }
  const dot = originalFilename.lastIndexOf('.');
  const renamed = dot > 0 ? name + originalFilename.slice(dot) : name;
  if (!isDocumentNameSegment(renamed)) {
    throw new ProcessDocumentsError('INVALID_DOCUMENT_NAME', 'Слишком длинное имя файла.');
  }
  return renamed;
}

export function assertSafeUploadName(relativeName: string): void {
  const parts = relativeName.split(/[\\/]/);
  if (parts.length > MAX_DOCUMENT_UPLOAD_PATH_SEGMENTS || parts.some((part) => !isDocumentNameSegment(part.trim()))) {
    throw new ProcessDocumentsError('INVALID_UPLOAD', 'Слишком длинный или недопустимый путь в загружаемой папке.');
  }
}

export function sanitizeDocumentName(value: string): string {
  return (
    String(value || 'file')
      .replace(/[\\/\0]/g, '_')
      .trim() || 'file'
  );
}

function splitFileName(filename: string): { base: string; extension: string } {
  const clean = sanitizeDocumentName(filename);
  const extensionIndex = clean.lastIndexOf('.');
  const hasExtension = extensionIndex > 0;
  return {
    base: hasExtension ? clean.slice(0, extensionIndex) : clean,
    extension: hasExtension ? clean.slice(extensionIndex) : '',
  };
}

export function splitRelativeDocumentName(rawName: string): { folders: string[]; filename: string } {
  const parts = String(rawName || '')
    .split(/[\\/]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (!parts.length) {
    return { folders: [], filename: 'file' };
  }

  return {
    folders: parts.slice(0, -1),
    filename: parts[parts.length - 1],
  };
}

export function safeStorageExtension(filename: string): string {
  const { extension } = splitFileName(filename);
  const safeExtension = extension
    .replace(/^\./, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 16);
  return safeExtension ? `.${safeExtension.toLowerCase()}` : '';
}

export function createUniqueDocumentName(requested: string, existingNames: Iterable<string>, isFile: boolean): string {
  const existing = new Set(existingNames);
  const clean = sanitizeDocumentName(requested);
  if (!existing.has(clean)) {
    return clean;
  }

  const { base, extension } = splitFileName(clean);
  let index = 1;
  while (existing.has(isFile ? `${base} (${index})${extension}` : `${base} (${index})`)) {
    index += 1;
  }
  return isFile ? `${base} (${index})${extension}` : `${base} (${index})`;
}

export function windowsName(title: string): string {
  let opening = true;
  const name = title
    .normalize('NFC')
    .replace(/"/g, () => {
      opening = !opening;
      return opening ? '»' : '«';
    })
    .replace(/[<>:/\\|?*]|\p{Cc}|\p{Cs}/gu, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (!name) return '_';
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name) ? '_' + name : name;
}

function utf8Length(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

// Keep the CRM limit and allow extraction on filesystems with a 255-byte component limit.
function fitDocumentName(base: string, suffix: string): string {
  let bytes = 255;
  for (const character of suffix) bytes -= utf8Length(character);
  let end = 0;
  for (const character of base) {
    bytes -= utf8Length(character);
    if (bytes < 0 || end + character.length + suffix.length > 200) break;
    end += character.length;
  }
  const stem = base.slice(0, end).replace(/[. ]+$/, '');
  return windowsName((stem || '_') + suffix);
}

export function uniqueWindowsName(title: string, file: boolean, names: Map<string, number>) {
  const clean = windowsName(title);
  const dot = file ? clean.lastIndexOf('.') : -1;
  const extension = dot > 0 && clean.length - dot < 20 ? clean.slice(dot) : '';
  const base = clean.slice(0, clean.length - extension.length);
  const candidate = (index: number) => {
    const suffix = (index === 1 ? '' : ' (' + index + ')') + extension;
    return fitDocumentName(base, suffix);
  };
  let name = candidate(1);
  const key = name.toLowerCase();
  let index = names.get(key) ?? 1;
  while (names.has(name.toLowerCase())) name = candidate(++index);
  names.set(key, index);
  names.set(name.toLowerCase(), 1);
  return name;
}
