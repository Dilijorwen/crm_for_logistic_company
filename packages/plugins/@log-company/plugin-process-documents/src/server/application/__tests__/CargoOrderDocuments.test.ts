/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { Plugin } from '@nocobase/server';
import { DocumentSectionAccess } from '../DocumentSectionAccess';
import { DocumentScopeService } from '../DocumentScopeService';
import { documentStorageOwnerPath } from '../documentStorageOwnerPath';
import type { DocumentFolderRecord, ProcessDocumentsRepository } from '../ports/ProcessDocumentsRepository';
import { NocoBaseProcessDocumentAccess } from '../../infrastructure/nocobase/NocoBaseProcessDocumentAccess';
import { DeleteProcessDocumentsForProcess } from '../DeleteProcessDocumentsForProcess';
import type { DocumentStorage } from '../ports/DocumentStorage';

const actor = { userId: '4', isRoot: false, authorizationContext: {} };
const request = { shipmentId: null, draftToken: null, cargoOrderId: '19', actor };
const folder: DocumentFolderRecord = {
  id: '90',
  title: 'Платежи',
  parentFolderId: null,
  cargoOrderId: '19',
  shipmentId: null,
  draftToken: null,
  createdById: '4',
};
describe('Документы заказа карго', () => {
  it('в архиве показывает только доступные заказы выбранной поставки без раскрытия имени клиента', async () => {
    const find = vi.fn().mockResolvedValue([{ get: () => '19' }]);
    const plugin = { db: { getCollection: () => ({}), getRepository: () => ({ find }) } } as unknown as Plugin;
    const access = new NocoBaseProcessDocumentAccess(
      plugin,
      new DocumentSectionAccess({ read: async () => [], save: vi.fn() }),
    );
    const permission = vi.spyOn(access, 'permissionFilter').mockResolvedValue(null);
    await expect(access.cargoOrders('20', actor)).resolves.toEqual([]);
    expect(find).not.toHaveBeenCalled();
    permission.mockResolvedValue({ client_id: '14' });
    await expect(access.cargoOrders('20', actor)).resolves.toEqual([{ id: '19', title: 'КГ-19' }]);
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ fields: ['id'], filter: { $and: [{ shipment_id: '20' }, { client_id: '14' }] } }),
    );
  });

  it('проверяет владельца при прямом обращении к файлу и изолирует папки заказов', async () => {
    const assertCargoOrderAccess = vi.fn(async () => undefined);
    const repository = { findFolderById: async () => folder } as unknown as ProcessDocumentsRepository;
    const service = new DocumentScopeService(repository, { assertAccess: vi.fn(), assertCargoOrderAccess });
    const target = await service.resolveForFolder(folder, null, 'read', actor);
    expect(documentStorageOwnerPath(target)).toBe('cargo/19');
    expect(assertCargoOrderAccess).toHaveBeenCalledWith('19', 'read', actor, undefined);
    await expect(service.requireFolder(folder.id, { mode: 'cargo', cargoOrderId: '20' })).rejects.toMatchObject({
      code: 'CROSS_SCOPE_FOLDER',
    });
    await expect(service.resolve({ ...request, shipmentId: '1', operation: 'write' })).rejects.toMatchObject({
      code: 'INVALID_DOCUMENT_SCOPE',
    });
  });
  it('для изменений требует update и применяет область данных заказа', async () => {
    const findOne = vi.fn().mockResolvedValue(null);
    const plugin = { db: { getCollection: () => ({}), getRepository: () => ({ findOne }) } } as unknown as Plugin;
    const access = new NocoBaseProcessDocumentAccess(
      plugin,
      new DocumentSectionAccess({ read: async () => [], save: vi.fn() }),
    );
    const permissionFilter = vi.spyOn(access, 'permissionFilter').mockResolvedValue({ russian_client_id: '14' });
    const transaction = { afterCommit: vi.fn() };
    await expect(access.assertCargoOrderAccess('19', 'read', actor, transaction)).rejects.toMatchObject({
      code: 'DOCUMENT_ACCESS_DENIED',
    });
    expect(permissionFilter).toHaveBeenLastCalledWith('cargo_orders', 'get', actor, undefined, undefined, transaction);
    expect(findOne.mock.calls[0][0].transaction).toBe(transaction);
    expect(findOne.mock.calls[0][0].filter).toEqual({ $and: [{ id: '19' }, { russian_client_id: '14' }] });
    permissionFilter.mockResolvedValue(null);
    for (const action of ['write', 'delete', 'rename'] as const) {
      await expect(access.assertCargoOrderAccess('19', action, actor)).rejects.toMatchObject({
        code: 'DOCUMENT_ACCESS_DENIED',
      });
      expect(permissionFilter).toHaveBeenLastCalledWith(
        'cargo_orders',
        'update',
        actor,
        undefined,
        undefined,
        undefined,
      );
    }
    await expect(access.assertCargoOrderAccess('19', 'read', { ...actor, isRoot: true })).rejects.toThrow();
    permissionFilter.mockResolvedValue({});
    await expect(access.assertCargoOrderAccess('19', 'read', { ...actor, isRoot: true })).rejects.toMatchObject({
      code: 'OWNER_NOT_FOUND',
    });
    findOne.mockResolvedValue({ id: '19' });
    await expect(access.assertCargoOrderAccess('19', 'read', actor)).resolves.toBeUndefined();
  });
  it('при удалении заказа ставит в очередь очистку только его объектов в общей транзакции', async () => {
    const database = {
      lockDocumentScope: vi.fn(),
      listDocumentsByOwner: vi.fn().mockResolvedValue([{ storageKey: 'cargo/19/document.pdf' }]),
      deleteDocumentsByOwner: vi.fn(),
      deleteFoldersByOwner: vi.fn(),
    };
    const storage = { enqueuePrefixDeletion: vi.fn(), enqueueDeletion: vi.fn() };
    const useCase = new DeleteProcessDocumentsForProcess(
      database as unknown as ProcessDocumentsRepository,
      storage as unknown as DocumentStorage,
    );
    const transaction = {};
    await useCase.execute({ cargoOrderId: '19', transaction });
    expect(database.deleteFoldersByOwner).toHaveBeenCalledWith({ mode: 'cargo', cargoOrderId: '19' }, transaction);
    expect(storage.enqueueDeletion).toHaveBeenCalledWith(['cargo/19/document.pdf'], transaction);
    expect(storage.enqueuePrefixDeletion).toHaveBeenCalledWith('cargo/19/', transaction);
  });
});
