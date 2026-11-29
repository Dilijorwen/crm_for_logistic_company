/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import type { PermitDocumentType } from '../../../domain/permit-document/PermitDocumentPolicy';
import { CompositePermitRegistryGateway, type PermitRegistrySource } from '../CompositePermitRegistryGateway';
import { EaeuPermitRegistryClient } from '../EaeuPermitRegistryClient';
import { EaeuResponseParser } from '../EaeuResponseParser';
import { FsaAuthTokenProvider } from '../FsaAuthTokenProvider';
import { FsaPermitRegistryClient } from '../FsaPermitRegistryClient';
import { FsaResponseParser } from '../FsaResponseParser';
import { SwisPermitRegistryClient } from '../SwisPermitRegistryClient';
import { SwisResponseParser } from '../SwisResponseParser';

function fixture(additionalSources: PermitRegistrySource[] = []) {
  const transport = { request: vi.fn() };
  const fsaUrl = 'https://fsa.test';
  const sources = {
    eaeu: new EaeuPermitRegistryClient(
      transport,
      new EaeuResponseParser(),
      { today: () => '2026-01-01' },
      'https://eaeu.test',
    ),
    swis: new SwisPermitRegistryClient(transport, new SwisResponseParser(), 'https://swis.test'),
    fsa: new FsaPermitRegistryClient(
      transport,
      new FsaAuthTokenProvider(transport, fsaUrl, 'anonymous', 'test-password'),
      new FsaResponseParser(),
      fsaUrl,
    ),
  };
  const gateway = new CompositePermitRegistryGateway([...additionalSources, sources.eaeu, sources.swis, sources.fsa]);
  const calls = Object.fromEntries(
    Object.entries(sources).map(([name, source]) => [
      name,
      {
        findByTitle: vi.spyOn(source, 'findByTitle').mockResolvedValue(null),
        findStatusByTitle: vi.spyOn(source, 'findStatusByTitle').mockResolvedValue(null),
        getByExternalId: vi.spyOn(source, 'getByExternalId').mockResolvedValue(null),
      },
    ]),
  );
  return { calls, gateway };
}

describe('CompositePermitRegistryGateway', () => {
  const examples: Array<[PermitDocumentType, string, string]> = [
    ['certificate_of_conformity', 'ЕАЭС KG 417/043.CN.02.08910', 'swis'],
    ['declaration_of_conformity', 'ЕАЭС KG417/013.Д.0002575', 'swis'],
    ['certificate_of_conformity', 'ЕАЭС RU С-CN.РА01.А.00001/26', 'fsa'],
    ['declaration_of_conformity', 'ЕАЭС RU Д-CN.РА01.А.00001/26', 'fsa'],
    ['state_registration_certificate', 'KG.01.01.01.001.R.000000.01.26', 'eaeu'],
  ];

  it.each(examples)('keeps all operations for %s %s with %s', async (documentType, title, sourceName) => {
    const { calls, gateway } = fixture();

    await gateway.findByTitle(documentType, title);
    await gateway.findStatusByTitle(documentType, title);
    await gateway.getByExternalId(documentType, 'saved-id', title);

    const selected = calls[sourceName];
    expect(selected.findByTitle).toHaveBeenCalledWith(documentType, title);
    expect(selected.findStatusByTitle).toHaveBeenCalledWith(documentType, title);
    expect(selected.getByExternalId).toHaveBeenCalledWith(documentType, 'saved-id', title);
    for (const other of Object.values(calls).filter((entry) => entry !== selected)) {
      expect(other.findByTitle).not.toHaveBeenCalled();
      expect(other.findStatusByTitle).not.toHaveBeenCalled();
      expect(other.getByExternalId).not.toHaveBeenCalled();
    }
  });

  it('accepts a new source ahead of FSA and does not fall through when that source fails', async () => {
    const source: PermitRegistrySource = {
      supports: (_type, title) => title.startsWith('NEW-'),
      findByTitle: vi.fn().mockRejectedValue(new Error('New registry unavailable')),
      findStatusByTitle: vi.fn(),
      getByExternalId: vi.fn(),
    };
    const { calls, gateway } = fixture([source]);

    await expect(gateway.findByTitle('certificate_of_conformity', 'NEW-1')).rejects.toThrow('New registry unavailable');
    expect(calls.fsa.findByTitle).not.toHaveBeenCalled();
  });

  it('rejects when no registered source accepts the document', async () => {
    const gateway = new CompositePermitRegistryGateway([]);
    await expect(gateway.findByTitle('certificate_of_conformity', 'DOC')).rejects.toMatchObject({
      code: 'REGISTRY_NOT_CONFIGURED',
    });
  });
});
