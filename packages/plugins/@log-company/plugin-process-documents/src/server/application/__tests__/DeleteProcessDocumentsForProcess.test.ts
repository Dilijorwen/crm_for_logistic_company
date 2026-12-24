/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { DeleteProcessDocumentsForProcess } from '../DeleteProcessDocumentsForProcess';
import { sharedDocumentKey } from '../ports/DocumentShare';
import type { DocumentStorage } from '../ports/DocumentStorage';
import type {
  ProcessDocumentRecord,
  ProcessDocumentsRepository,
  TransactionContext,
} from '../ports/ProcessDocumentsRepository';

function documentRecord(id: string, storageKey: string): ProcessDocumentRecord {
  return {
    id,
    title: `${id}.pdf`,
    originalFilename: `${id}.pdf`,
    shipmentId: 'shipment-1',
    draftToken: null,
    folderId: null,
    storageKey,
    mimeType: 'application/pdf',
    fileSize: 1,
    createdById: 'user-1',
  };
}

function dependencies(documents: ProcessDocumentRecord[]) {
  const listDocumentsByOwner = vi.fn().mockResolvedValue(documents);
  const deleteDocumentsByOwner = vi.fn().mockResolvedValue(undefined);
  const deleteFoldersByOwner = vi.fn().mockResolvedValue(undefined);
  const enqueuePrefixDeletion = vi.fn().mockResolvedValue(undefined);
  const enqueueDeletion = vi.fn().mockResolvedValue(undefined);
  const transaction: TransactionContext = {};

  return {
    repository: {
      withTransaction: (work: (tx: TransactionContext) => Promise<unknown>) => work(transaction),
      lockDocumentScope: vi.fn(),
      listDocumentsByOwner,
      deleteDocumentsByOwner,
      deleteFoldersByOwner,
    } as unknown as ProcessDocumentsRepository,
    storage: { enqueuePrefixDeletion, enqueueDeletion } as unknown as DocumentStorage,
    listDocumentsByOwner,
    deleteDocumentsByOwner,
    deleteFoldersByOwner,
    enqueuePrefixDeletion,
    enqueueDeletion,
    transaction,
  };
}

describe('DeleteProcessDocumentsForProcess', () => {
  it('передаёт в очередь MinIO только объектные ключи и не распространяет подтверждение на карго', async () => {
    const deps = dependencies([
      documentRecord('1', 'shipments/drafts/token/file'),
      documentRecord('2', sharedDocumentKey('2')),
    ]);
    const prepare = vi.fn();
    const shared = { prepareOwnerRemoval: vi.fn().mockResolvedValue(prepare) };
    const cleanup = new DeleteProcessDocumentsForProcess(deps.repository, deps.storage, shared);
    const deferWorkspaceRemoval = vi.fn();
    const options = { transaction: deps.transaction, deferWorkspaceRemoval };
    await expect(cleanup.execute({ cargoOrderId: '3', ...options })).rejects.toMatchObject({
      code: 'OWNER_HAS_SHARED_DOCUMENTS',
    });
    await expect(cleanup.execute({ shipmentId: '3', transaction: deps.transaction })).rejects.toMatchObject({
      code: 'OWNER_HAS_SHARED_DOCUMENTS',
    });
    expect(deferWorkspaceRemoval).not.toHaveBeenCalled();
    await cleanup.execute({ shipmentId: '3', ...options });
    expect(deferWorkspaceRemoval).toHaveBeenCalledWith(prepare);
    expect(prepare).not.toHaveBeenCalled();
    expect(deps.enqueueDeletion).toHaveBeenCalledWith(['shipments/drafts/token/file'], deps.transaction);
    expect(deps.enqueuePrefixDeletion).toHaveBeenCalledWith('shipments/3/', deps.transaction);
  });

  it.each([{ shipmentId: '41' }, { runId: '42' }, { cargoOrderId: '43' }])(
    'сохраняет документы и папки владельца %j, пока есть хотя бы один сетевой файл',
    async (owner) => {
      const deps = dependencies([
        documentRecord('1', 'shipments/drafts/token/1.pdf'),
        { ...documentRecord('2', sharedDocumentKey('2')), folderId: '7' },
      ]);
      const useCase = new DeleteProcessDocumentsForProcess(deps.repository, deps.storage);

      await expect(useCase.execute({ ...owner, transaction: deps.transaction })).rejects.toMatchObject({
        code: 'OWNER_HAS_SHARED_DOCUMENTS',
        message: expect.stringContaining('сетевой папке'),
      });
      expect(deps.deleteDocumentsByOwner).not.toHaveBeenCalled();
      expect(deps.deleteFoldersByOwner).not.toHaveBeenCalled();
      expect(deps.enqueueDeletion).not.toHaveBeenCalled();
      expect(deps.enqueuePrefixDeletion).not.toHaveBeenCalled();
    },
  );

  it('queues exact linked and shipment-prefixed keys in the shipment transaction', async () => {
    const firstDocument = documentRecord('document-1', 'shipments/drafts/token/document-1.pdf');
    const secondDocument = documentRecord('document-2', 'shipments/shipment-1/document-2.pdf');
    const deps = dependencies([firstDocument, secondDocument]);
    const transaction: TransactionContext = {};
    const useCase = new DeleteProcessDocumentsForProcess(deps.repository, deps.storage);

    await useCase.execute({ shipmentId: 'shipment-1', transaction });

    expect(deps.listDocumentsByOwner).toHaveBeenCalledWith({ mode: 'shipment', shipmentId: 'shipment-1' }, transaction);
    expect(deps.enqueuePrefixDeletion).toHaveBeenCalledWith('shipments/shipment-1/', transaction);
    expect(deps.deleteDocumentsByOwner).toHaveBeenCalledWith(
      { mode: 'shipment', shipmentId: 'shipment-1' },
      transaction,
    );
    expect(deps.deleteFoldersByOwner).toHaveBeenCalledWith({ mode: 'shipment', shipmentId: 'shipment-1' }, transaction);
    expect(deps.enqueueDeletion).toHaveBeenCalledWith(
      [firstDocument.storageKey, secondDocument.storageKey],
      transaction,
    );
  });

  it('queues only the deleted run’s files in the caller’s transaction', async () => {
    const document = documentRecord('document-1', 'runs/41/document-1.pdf');
    const deps = dependencies([document]);
    const useCase = new DeleteProcessDocumentsForProcess(deps.repository, deps.storage);

    await useCase.execute({ runId: '41', transaction: deps.transaction });

    expect(deps.deleteDocumentsByOwner).toHaveBeenCalledWith({ mode: 'run', runId: '41' }, deps.transaction);
    expect(deps.deleteFoldersByOwner).toHaveBeenCalledWith({ mode: 'run', runId: '41' }, deps.transaction);
    expect(deps.enqueueDeletion).toHaveBeenCalledWith([document.storageKey], deps.transaction);
    expect(deps.enqueuePrefixDeletion).toHaveBeenCalledWith('runs/41/', deps.transaction);
  });

  it('creates a transaction for cleanup when called without one', async () => {
    const document = documentRecord('document-1', 'shipments/shipment-1/document-1.pdf');
    const deps = dependencies([document]);
    const useCase = new DeleteProcessDocumentsForProcess(deps.repository, deps.storage);

    await useCase.execute({ shipmentId: 'shipment-1' });

    expect(deps.enqueueDeletion).toHaveBeenCalledWith([document.storageKey], deps.transaction);
  });

  it('does not schedule MinIO deletion when database cleanup fails', async () => {
    const document = documentRecord('document-1', 'shipments/shipment-1/document-1.pdf');
    const deps = dependencies([document]);
    const databaseError = new Error('Database cleanup failed');
    deps.deleteDocumentsByOwner.mockRejectedValue(databaseError);
    const transaction: TransactionContext = { afterCommit: vi.fn() };
    const useCase = new DeleteProcessDocumentsForProcess(deps.repository, deps.storage);

    await expect(useCase.execute({ shipmentId: 'shipment-1', transaction })).rejects.toThrow(databaseError);

    expect(transaction.afterCommit).not.toHaveBeenCalled();
    expect(deps.deleteFoldersByOwner).not.toHaveBeenCalled();
    expect(deps.enqueueDeletion).not.toHaveBeenCalled();
  });
});
