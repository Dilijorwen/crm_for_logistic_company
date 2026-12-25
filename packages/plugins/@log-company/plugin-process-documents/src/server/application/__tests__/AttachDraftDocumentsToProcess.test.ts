/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { AttachDraftDocumentsToProcess } from '../AttachDraftDocumentsToProcess';
import { FolderPatternAccess } from '../FolderPatternAccess';
import { folderPatternKey } from '../../domain/documents/FolderPattern';
import type { TransactionContext, ProcessDocumentsRepository } from '../ports/ProcessDocumentsRepository';

function repositoryStub(options: { hasForeignOwner: boolean }) {
  const draftHasRecordsOwnedByOther = vi.fn().mockResolvedValue(options.hasForeignOwner);
  const attachDraftToShipment = vi.fn().mockResolvedValue(undefined);
  return {
    repository: {
      withTransaction: <T>(work: (transaction: TransactionContext) => Promise<T>) => work({}),
      lockDocumentScope: vi.fn(),
      listDraftFolders: vi.fn(async () => []),
      draftHasRecordsOwnedByOther,
      attachDraftToShipment,
    } as unknown as ProcessDocumentsRepository,
    draftHasRecordsOwnedByOther,
    attachDraftToShipment,
  };
}

describe('AttachDraftDocumentsToProcess', () => {
  it('attaches a draft owned by the shipment creator', async () => {
    const { repository, attachDraftToShipment } = repositoryStub({ hasForeignOwner: false });
    const useCase = new AttachDraftDocumentsToProcess(repository);
    const transaction = {};

    await useCase.execute({
      draftToken: 'draft-token-123456',
      shipmentId: 'shipment-1',
      actorId: 'user-1',
      isRoot: false,
      transaction,
    });

    expect(attachDraftToShipment).toHaveBeenCalledWith('draft-token-123456', 'shipment-1', transaction, 'user-1');
  });

  it('повторно проверяет общее правило перед публикацией ранее загруженного черновика', async () => {
    const { repository, attachDraftToShipment } = repositoryStub({ hasForeignOwner: false });
    const base = { shipmentId: null, draftToken: 'draft-token-123456', createdById: '7' };
    vi.mocked(repository.listDraftFolders).mockResolvedValue([
      { ...base, id: '1', title: 'Архив', parentFolderId: null },
      { ...base, id: '2', title: 'Счета', parentFolderId: '1' },
    ]);
    const key = folderPatternKey({ mode: 'shipment', shipmentId: '42' }, ['Архив', 'Счета']);
    const readPatterns = vi
      .fn()
      .mockResolvedValue(new Map([[key, [{ kind: 'role', subject: 'manager', rights: { write: false } }]]]));
    const action = new AttachDraftDocumentsToProcess(repository, undefined, new FolderPatternAccess({ readPatterns }));
    const request = {
      draftToken: base.draftToken,
      shipmentId: '42',
      actorId: '7',
      isRoot: false,
      roles: ['manager'],
      transaction: {},
    };
    await expect(action.execute(request)).rejects.toMatchObject({ code: 'DOCUMENT_ACCESS_DENIED' });
    expect(attachDraftToShipment).not.toHaveBeenCalled();
    expect(readPatterns).toHaveBeenCalledWith(expect.arrayContaining([key]), request.transaction);
    readPatterns.mockResolvedValue(new Map());
    await action.execute(request);
    expect(attachDraftToShipment).toHaveBeenCalledWith(base.draftToken, '42', request.transaction, request.actorId);
  });

  it('rejects a draft containing records owned by another user', async () => {
    const { repository, attachDraftToShipment } = repositoryStub({ hasForeignOwner: true });
    const useCase = new AttachDraftDocumentsToProcess(repository);

    await expect(
      useCase.execute({
        draftToken: 'draft-token-123456',
        shipmentId: 'shipment-1',
        actorId: 'user-1',
        isRoot: false,
      }),
    ).rejects.toMatchObject({ code: 'DRAFT_ACCESS_DENIED' });
    expect(attachDraftToShipment).not.toHaveBeenCalled();
  });
});
