/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { DocumentLinks } from '../DocumentLinks';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import type { DocumentScope } from '../../domain/documents/DocumentScope';

const actor = { userId: '5', isRoot: false, authorizationContext: {} };
const key = { kind: 'document' as const, fileId: '17', ownerId: '17' };
const file = { id: '17', title: 'Акт.pdf', fileSize: 5, storageKey: 'private/first', folderId: '6', draftToken: null };
const denied = new ProcessDocumentsError('DOCUMENT_ACCESS_DENIED', 'Нет доступа');
function setup(scope: DocumentScope) {
  const scopes = {
    requireDocument: vi.fn().mockResolvedValue(file),
    resolveForDocument: vi.fn().mockResolvedValue(scope),
  };
  const files = {
    execute: vi.fn().mockResolvedValue({ filename: file.title, content: 'original' }),
    sharedVersion: vi.fn(),
  };
  const meta = { open: vi.fn().mockResolvedValue({ filename: 'Счёт.pdf', content: { identity: 'v1', size: 3 } }) };
  const record = { open: vi.fn(), execute: vi.fn() };
  const render = vi.fn().mockResolvedValue({ kind: 'text', text: 'Просмотр' });
  return {
    service: new DocumentLinks(scopes, files, meta, record, render, (value) =>
      createHash('sha256').update(value).digest('hex'),
    ),
    scopes,
    files,
    meta,
    record,
  };
}

it('проверяет сетевой файл и доступ к вложению карточки в транзакции пересылки', async () => {
  const tx = { afterCommit: vi.fn() };
  const scope = { mode: 'company' as const, companyId: '71' };
  const { service, scopes, files, meta } = setup(scope);
  const shared = { ...file, storageKey: 'smb:17' };
  scopes.requireDocument.mockResolvedValueOnce(shared);
  await service.describe(key, actor, tx);
  expect(scopes.requireDocument).toHaveBeenCalledWith('17', tx);
  expect(scopes.resolveForDocument).toHaveBeenCalledWith(shared, null, 'read', actor, tx);
  expect(scopes.resolveForDocument).toHaveBeenCalledWith(shared, null, 'download', actor, tx);
  expect(files.sharedVersion).toHaveBeenCalledWith(scope, shared, tx);
  await service.describe({ kind: 'contracts', ownerId: '86', fileId: '15', companyId: '71' }, actor, tx);
  const source = { collection: 'contracts', recordId: '86', attachmentId: '15', companyId: '71' };
  expect(meta.open).toHaveBeenCalledWith(source, actor, 'read', tx);
  expect(meta.open).toHaveBeenCalledWith(source, actor, 'download', tx);
});

it.each<DocumentScope>([
  { mode: 'cargo', cargoOrderId: '7' },
  { mode: 'company', companyId: '11' },
  { mode: 'run', runId: '12' },
])('проверяет исходный документ и права при каждом обращении %j', async (scope) => {
  const { service, scopes, files } = setup(scope);
  const info = await service.describe(key, actor);
  const version = info?.fingerprint ?? '';
  expect(files.sharedVersion).not.toHaveBeenCalled();
  expect(info).toMatchObject({ name: 'Акт.pdf', canDownload: true });
  expect(JSON.stringify(info)).not.toContain(file.storageKey);
  expect(await service.download(key, actor, version)).toMatchObject({ content: 'original' });
  expect(files.execute).toHaveBeenCalledWith(
    expect.objectContaining({
      actor,
      operation: 'download',
      archive: expect.objectContaining({ scope, folderId: '6' }),
    }),
  );
  scopes.requireDocument.mockResolvedValueOnce({ ...file, storageKey: 'private/second' });
  expect(await service.download(key, actor, version)).toBeUndefined();
  scopes.requireDocument.mockResolvedValueOnce({ ...file, draftToken: 'temporary' });
  expect(await service.describe(key, actor)).toBeUndefined();
  scopes.resolveForDocument.mockRejectedValue(denied);
  await expect(service.protectedPreview(key, actor, version)).rejects.toBe(denied);
  expect(files.execute).toHaveBeenCalledOnce();
});

it('сохраняет защиту от скачивания и разделяет каталоги компаний', async () => {
  const { service, meta, record } = setup({ mode: 'company', companyId: '71' });
  const recordKey = { kind: 'contracts' as const, ownerId: '86', fileId: '15', companyId: '71' };
  meta.open.mockResolvedValueOnce({ filename: 'Счёт.pdf', content: { identity: 'v1' } }).mockRejectedValueOnce(denied);
  const info = await service.describe(recordKey, actor);
  expect(info?.canDownload).toBe(false);
  const version = info?.fingerprint ?? '';
  expect(await service.download({ ...recordKey, companyId: '73' }, actor, version)).toBeUndefined();
  expect(record.open).not.toHaveBeenCalled();
  record.open.mockResolvedValueOnce({ filename: 'Счёт.pdf', content: 'bytes' }).mockRejectedValueOnce(denied);
  expect(await service.protectedPreview(recordKey, actor, version)).toEqual({ kind: 'text', text: 'Просмотр' });
  await expect(service.download(recordKey, actor, version)).rejects.toBe(denied);
  expect(record.open).toHaveBeenLastCalledWith(
    { collection: 'contracts', recordId: '86', attachmentId: '15', companyId: '71' },
    actor,
    'download',
  );
});
