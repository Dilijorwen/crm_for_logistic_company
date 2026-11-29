/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { PermitDocumentRepository } from '../ports/PermitDocumentRepository';
import type { FsaTechnicalRegulationCatalog, PermitRegistryGateway } from '../ports/PermitRegistryGateway';
import type { SyncClock, SyncLogger } from '../ports/PermitDocumentSyncSupport';
import { SynchronizePermitDocument } from '../SynchronizePermitDocument';

function fixture(externalId: string | null = null) {
  const repository = {
    findById: vi.fn().mockResolvedValue({
      id: '10',
      title: 'DOC-1',
      documentType: 'declaration_of_conformity',
      category: 'ordinary',
      externalId,
      syncStatus: 'PENDING',
      status: null,
      lastCheckedAt: null,
    }),
    findTechnicalRegulationsByFsaIds: vi.fn().mockResolvedValue([]),
    markPending: vi.fn(),
    markNotFound: vi.fn().mockResolvedValue('UPDATED'),
    markError: vi.fn().mockResolvedValue('UPDATED'),
    applySuccess: vi.fn().mockResolvedValue('UPDATED'),
    listPendingIds: vi.fn(),
    applyStatusCheck: vi.fn(),
    listDailyFullSyncDueIds: vi.fn(),
    listDailyStatusCheckDueIds: vi.fn(),
    clearTechnicalRegulations: vi.fn(),
  } as unknown as PermitDocumentRepository;
  const gateway = {
    findByTitle: vi.fn(),
    findStatusByTitle: vi.fn(),
    getByExternalId: vi.fn(),
  } as unknown as PermitRegistryGateway;
  const fsaTechnicalRegulations: FsaTechnicalRegulationCatalog = { getTechnicalRegulations: vi.fn() };
  const clock = { now: () => new Date('2026-08-28T00:00:00Z') } as SyncClock;
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as SyncLogger;
  return {
    repository,
    gateway,
    fsaTechnicalRegulations,
    useCase: new SynchronizePermitDocument(repository, gateway, clock, logger, fsaTechnicalRegulations),
  };
}

const card = {
  externalId: '101',
  externalStatus: '6',
  documentName: 'DOC-1',
  documentType: 'declaration_of_conformity' as const,
  validFrom: '2026-08-01',
  validUntil: '2027-08-01',
  status: 'valid' as const,
  productInformation: 'Product',
  technicalRegulations: [{ fsaId: 17 }],
};

describe('SynchronizePermitDocument', () => {
  it('never calls any registry for voluntary documents, including manual checks', async () => {
    const { repository, gateway, useCase } = fixture();
    vi.mocked(repository.findById).mockResolvedValue({
      id: '10',
      title: 'ДОБ',
      documentType: 'certificate_of_conformity',
      category: 'voluntary',
      externalId: null,
      syncStatus: 'NOT_REQUIRED',
      status: 'valid',
      lastCheckedAt: null,
    });
    await expect(useCase.execute('10')).resolves.toBe('NOT_REQUIRED');
    expect(gateway.findByTitle).not.toHaveBeenCalled();
    expect(gateway.getByExternalId).not.toHaveBeenCalled();
    expect(repository.markError).not.toHaveBeenCalled();
  });

  it('searches once, resolves an unknown FSA regulation and applies one atomic result', async () => {
    const { repository, gateway, fsaTechnicalRegulations, useCase } = fixture();
    vi.mocked(gateway.findByTitle).mockResolvedValue(card);
    vi.mocked(fsaTechnicalRegulations.getTechnicalRegulations).mockResolvedValue([
      { fsaId: 17, docNum: 'ТР ТС 008/2011', name: 'О безопасности игрушек' },
    ]);

    await expect(useCase.execute('10')).resolves.toBe('SUCCESS');
    expect(gateway.findByTitle).toHaveBeenCalledWith('declaration_of_conformity', 'DOC-1');
    expect(gateway.getByExternalId).not.toHaveBeenCalled();
    expect(repository.applySuccess).toHaveBeenCalledWith(
      expect.objectContaining({ id: '10', title: 'DOC-1' }),
      card,
      'DOC-1 от 01.08.2026 до 01.08.2027',
      [{ fsaId: 17, docNum: 'ТР ТС 008/2011', name: 'О безопасности игрушек' }],
      new Date('2026-08-28T00:00:00Z'),
    );
  });

  it('fetches the full card by its saved external ID', async () => {
    const { gateway, useCase } = fixture('101');
    vi.mocked(gateway.getByExternalId).mockResolvedValue({ ...card, technicalRegulations: [] });

    await expect(useCase.execute('10')).resolves.toBe('SUCCESS');
    expect(gateway.getByExternalId).toHaveBeenCalledWith('declaration_of_conformity', '101', 'DOC-1');
    expect(gateway.findByTitle).not.toHaveBeenCalled();
  });

  it('uses resolved regulations and fetches each uncached FSA ID once', async () => {
    const { repository, gateway, fsaTechnicalRegulations, useCase } = fixture();
    const resolvedReference = { docNum: 'ТР ТС 021/2011', name: 'О безопасности пищевой продукции' };
    const cachedRegulation = { fsaId: 17, docNum: 'ТР ТС 008/2011', name: 'О безопасности игрушек' };
    const missingRegulation = { fsaId: 19, docNum: 'ТР ТС 019/2011', name: null };
    const cardWithRegulations = {
      ...card,
      technicalRegulations: [{ fsaId: 17 }, { fsaId: 19 }, resolvedReference, { fsaId: 19 }],
    };
    vi.mocked(gateway.findByTitle).mockResolvedValue(cardWithRegulations);
    vi.mocked(repository.findTechnicalRegulationsByFsaIds).mockResolvedValue([{ id: '1', ...cachedRegulation }]);
    vi.mocked(fsaTechnicalRegulations.getTechnicalRegulations).mockResolvedValue([missingRegulation]);

    await expect(useCase.execute('10')).resolves.toBe('SUCCESS');
    expect(fsaTechnicalRegulations.getTechnicalRegulations).toHaveBeenCalledTimes(1);
    expect(fsaTechnicalRegulations.getTechnicalRegulations).toHaveBeenCalledWith([19]);
    expect(repository.applySuccess).toHaveBeenCalledWith(
      expect.objectContaining({ id: '10' }),
      cardWithRegulations,
      'DOC-1 от 01.08.2026 до 01.08.2027',
      [{ fsaId: null, ...resolvedReference }, cachedRegulation, missingRegulation],
      expect.any(Date),
    );
  });

  it('fails the import when the FSA catalog omits a referenced regulation', async () => {
    const { repository, gateway, fsaTechnicalRegulations, useCase } = fixture();
    vi.mocked(gateway.findByTitle).mockResolvedValue(card);
    vi.mocked(fsaTechnicalRegulations.getTechnicalRegulations).mockResolvedValue([]);

    await expect(useCase.execute('10')).resolves.toBe('ERROR');
    expect(repository.applySuccess).not.toHaveBeenCalled();
    expect(repository.markError).toHaveBeenCalledWith(
      expect.objectContaining({ id: '10' }),
      expect.any(Date),
      'INVALID_REGISTRY_RESPONSE',
    );
  });

  it('stores an open-ended declaration and builds its name from the registration date', async () => {
    const { repository, gateway, useCase } = fixture();
    const openEndedCard = { ...card, validUntil: null, technicalRegulations: [] };
    vi.mocked(gateway.findByTitle).mockResolvedValue(openEndedCard);

    await expect(useCase.execute('10')).resolves.toBe('SUCCESS');
    expect(repository.applySuccess).toHaveBeenCalledWith(
      expect.objectContaining({ id: '10', title: 'DOC-1' }),
      openEndedCard,
      'DOC-1 от 01.08.2026',
      [],
      new Date('2026-08-28T00:00:00Z'),
    );
  });

  it('marks a new document as NOT_FOUND but treats a missing saved card as ERROR', async () => {
    const primary = fixture();
    vi.mocked(primary.gateway.findByTitle).mockResolvedValue(null);
    await expect(primary.useCase.execute('10')).resolves.toBe('NOT_FOUND');
    expect(primary.repository.markNotFound).toHaveBeenCalled();

    const saved = fixture('101');
    vi.mocked(saved.gateway.getByExternalId).mockResolvedValue(null);
    await expect(saved.useCase.execute('10')).resolves.toBe('ERROR');
    expect(saved.repository.markError).toHaveBeenCalledWith(
      expect.objectContaining({ id: '10' }),
      expect.any(Date),
      'REGISTRY_RECORD_MISSING',
    );
  });

  it.each(['STALE', 'MISSING'] as const)(
    'returns %s when the document no longer matches after a saved card disappears',
    async (result) => {
      const { repository, gateway, useCase } = fixture('101');
      vi.mocked(gateway.getByExternalId).mockResolvedValue(null);
      vi.mocked(repository.markError).mockResolvedValue(result);

      await expect(useCase.execute('10')).resolves.toBe(result);
    },
  );

  it('stores only a safe error code when a registry response is invalid', async () => {
    const { repository, gateway, useCase } = fixture();
    vi.mocked(gateway.findByTitle).mockResolvedValue({ ...card, status: 'valid', productInformation: '' });

    await expect(useCase.execute('10')).resolves.toBe('ERROR');
    expect(repository.markError).toHaveBeenCalledWith(
      expect.objectContaining({ id: '10' }),
      expect.any(Date),
      'INVALID_REGISTRY_RESPONSE',
    );
  });

  it('shares an active synchronization between repeated requests for the same document', async () => {
    const { gateway, fsaTechnicalRegulations, useCase } = fixture();
    let resolveCard: ((value: typeof card) => void) | null = null;
    vi.mocked(gateway.findByTitle).mockReturnValue(
      new Promise((resolve) => {
        resolveCard = resolve;
      }),
    );
    vi.mocked(fsaTechnicalRegulations.getTechnicalRegulations).mockResolvedValue([
      { fsaId: 17, docNum: 'ТР ТС 008/2011', name: 'О безопасности игрушек' },
    ]);

    const first = useCase.execute('10');
    const second = useCase.execute('10');
    resolveCard?.(card);

    await expect(Promise.all([first, second])).resolves.toEqual(['SUCCESS', 'SUCCESS']);
    expect(gateway.findByTitle).toHaveBeenCalledOnce();
  });
});
