/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { DocumentScopeService } from '../DocumentScopeService';
import { DocumentDeletionVersions } from '../DocumentDeletionVersions';
import { DeleteProcessDocument } from '../DeleteProcessDocument';
import type { DocumentStorage } from '../ports/DocumentStorage';
import type {
  ProcessDocumentRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from '../ports/ProcessDocumentsRepository';

const versions = new DocumentDeletionVersions((value) => value);
const document: ProcessDocumentRecord = {
  id: '101',
  title: 'invoice.pdf',
  originalFilename: 'invoice.pdf',
  shipmentId: '202',
  draftToken: null,
  folderId: null,
  storageKey: 'shipments/202/invoice.pdf',
  mimeType: 'application/pdf',
  fileSize: 128,
  createdById: '7',
};

function dependencies() {
  const transaction: TransactionContext = {};
  const deleteDocument = vi.fn().mockResolvedValue(undefined);
  const withTransaction = vi.fn(async <T>(work: (currentTransaction: TransactionContext) => Promise<T>) =>
    work(transaction),
  );
  const repository = {
    withTransaction,
    deleteDocument,
    lockDocumentScope: vi.fn(),
  } as unknown as ProcessDocumentsRepository;
  const requireDocument = vi.fn().mockResolvedValue(document);
  const resolveForDocument = vi.fn().mockResolvedValue({ mode: 'shipment', shipmentId: '202' });
  const scopeService = { requireDocument, resolveForDocument } as unknown as DocumentScopeService;
  const enqueueDeletion = vi.fn().mockResolvedValue(undefined);
  const storage = { enqueueDeletion } as unknown as DocumentStorage;
  return {
    repository,
    scopeService,
    storage,
    transaction,
    deleteDocument,
    withTransaction,
    requireDocument,
    resolveForDocument,
    enqueueDeletion,
  };
}

describe('DeleteProcessDocument', () => {
  it('distinguishes a same-size edit from the same modification time in another time zone', async () => {
    const deps = dependencies();
    const remove = new DeleteProcessDocument(deps.repository, deps.scopeService, deps.storage, versions);
    const current = { ...document, updatedAt: '2026-11-04T15:00:00+10:00' };
    deps.requireDocument.mockResolvedValue(current);
    const target = {
      documentId: current.id,
      draftToken: null,
      actor: { userId: '7', isRoot: false, authorizationContext: {} },
    };
    const versionAt = (updatedAt: Date) => versions.file({ ...document, updatedAt });
    await expect(
      remove.execute({ ...target, deletionVersion: versionAt(new Date('2026-11-04T04:59:59Z')) }),
    ).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_CONFLICT' });
    expect(deps.deleteDocument).not.toHaveBeenCalled();
    expect(deps.enqueueDeletion).not.toHaveBeenCalled();
    await remove.execute({ ...target, deletionVersion: versionAt(new Date('2026-11-04T05:00:00Z')) });
    expect(deps.deleteDocument).toHaveBeenCalledOnce();
  });

  it('records the exact object key in the metadata deletion transaction', async () => {
    const deps = dependencies();
    const useCase = new DeleteProcessDocument(deps.repository, deps.scopeService, deps.storage, versions);

    await useCase.execute({
      documentId: document.id,
      draftToken: null,
      actor: { userId: '7', isRoot: false, authorizationContext: {} },
    });

    expect(deps.deleteDocument).toHaveBeenCalledWith(document.id, deps.transaction);
    expect(deps.enqueueDeletion).toHaveBeenCalledWith([document.storageKey], deps.transaction);
    expect(deps.deleteDocument.mock.invocationCallOrder[0]).toBeLessThan(
      deps.enqueueDeletion.mock.invocationCallOrder[0],
    );
  });

  it('rejects unauthorized deletion before changing metadata or enqueuing cleanup', async () => {
    const deps = dependencies();
    const denied = new Error('Access denied');
    deps.resolveForDocument.mockRejectedValueOnce(denied);
    const useCase = new DeleteProcessDocument(deps.repository, deps.scopeService, deps.storage, versions);

    await expect(
      useCase.execute({
        documentId: document.id,
        draftToken: null,
        actor: { userId: '7', isRoot: false, authorizationContext: {} },
      }),
    ).rejects.toThrow(denied);

    expect(deps.withTransaction).not.toHaveBeenCalled();
    expect(deps.enqueueDeletion).not.toHaveBeenCalled();
  });

  it('fails the metadata transaction when cleanup cannot be enqueued', async () => {
    const deps = dependencies();
    const storageError = new Error('Queue unavailable');
    deps.enqueueDeletion.mockRejectedValue(storageError);
    const useCase = new DeleteProcessDocument(deps.repository, deps.scopeService, deps.storage, versions);

    await expect(
      useCase.execute({
        documentId: document.id,
        draftToken: null,
        actor: { userId: '7', isRoot: false, authorizationContext: {} },
      }),
    ).rejects.toThrow(storageError);
  });
});
