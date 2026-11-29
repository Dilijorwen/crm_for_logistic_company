/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  documentRecordId,
  isDocumentFormResource,
  type FormDocumentSaveTarget,
} from '../../../contracts/processDocuments';
import { assertSafeUploadName } from '../../domain/documents/DocumentName';

export interface PersistedDraftFile {
  id: string;
  path: string;
  originalName: string;
  size: number;
  mimeType: string;
}

export interface PersistedDocumentDraft {
  token: string;
  actor: string;
  form: FormDocumentSaveTarget;
  folderId?: string;
  files: PersistedDraftFile[];
  emptyFolders?: string[];
  expires: number;
}

const manifest = 'manifest.json';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const isUuid = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Неверные метаданные черновика.');
  return value as Record<string, unknown>;
}

function fileName(value: string): string {
  if (value !== path.basename(value) || value === '.' || value === '..' || value === manifest || !value) {
    throw new Error('Неверный путь временного файла.');
  }
  return value;
}

export async function writeDraftManifest(directory: string, draft: PersistedDocumentDraft): Promise<void> {
  const target = path.join(directory, manifest);
  const temporary = path.join(directory, randomUUID() + '.tmp');
  const files = draft.files.map((file) => {
    const name = fileName(path.relative(directory, file.path));
    return { ...file, path: name };
  });
  try {
    await writeFile(temporary, JSON.stringify({ ...draft, files }), { flag: 'wx', mode: 0o600 });
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function removeDraftManifest(directory: string): Promise<void> {
  await rm(path.join(directory, manifest), { force: true });
}

export async function readDraftManifest(directory: string): Promise<PersistedDocumentDraft> {
  const target = path.join(directory, manifest);
  const info = await lstat(target);
  if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('Недоступны метаданные черновика.');
  const { token, actor, form: value, folderId, files: rows, emptyFolders, expires } = object(
    JSON.parse(await readFile(target, 'utf8')),
  );
  const { resource, recordId } = object(value);
  if (
    !isUuid(token) ||
    typeof actor !== 'string' || !actor ||
    !isDocumentFormResource(resource) ||
    (recordId !== null && !documentRecordId(recordId)) ||
    (folderId !== undefined && typeof folderId !== 'string') ||
    typeof expires !== 'number' || !Number.isSafeInteger(expires) ||
    !Array.isArray(rows) ||
    (emptyFolders !== undefined && (!Array.isArray(emptyFolders) || emptyFolders.some((name) => typeof name !== 'string')))
  ) throw new Error('Неверные метаданные черновика.');
  const files = rows.map((row): PersistedDraftFile => {
    const { id, path: name, originalName, size, mimeType } = object(row);
    if (
      !isUuid(id) || typeof name !== 'string' || typeof originalName !== 'string' ||
      typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || typeof mimeType !== 'string'
    ) throw new Error('Неверные метаданные временного файла.');
    assertSafeUploadName(originalName);
    return { id, path: path.join(directory, fileName(name)), originalName, size, mimeType };
  });
  const folders = Array.isArray(emptyFolders) ? emptyFolders as string[] : undefined;
  folders?.forEach(assertSafeUploadName);
  if (!files.length && !folders?.length) throw new Error('Пустой черновик.');
  return {
    token,
    actor,
    form: { resource, recordId: documentRecordId(recordId) ?? null },
    folderId: typeof folderId === 'string' ? folderId : undefined,
    files,
    emptyFolders: folders,
    expires,
  };
}
