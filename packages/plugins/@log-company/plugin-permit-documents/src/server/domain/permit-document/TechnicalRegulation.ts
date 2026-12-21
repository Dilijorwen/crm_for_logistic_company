/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { ResolvedTechnicalRegulationReference } from './RegistryDocument';
import { RegistryError } from './RegistryErrors';

export interface TechnicalRegulationCandidate extends ResolvedTechnicalRegulationReference {
  fsaId: number | null;
}

function conflict(message: string): never {
  throw new RegistryError('TECHNICAL_REGULATION_CONFLICT', message, false);
}

export function assertSameRegulation(current: TechnicalRegulationCandidate, candidate: TechnicalRegulationCandidate) {
  if (current.docNum !== candidate.docNum) conflict('FSA regulation number changed.');
  if (current.fsaId !== null && candidate.fsaId !== null && current.fsaId !== candidate.fsaId) {
    conflict('The same technical regulation number has different FSA identifiers.');
  }
}

export function uniqueRegulations(candidates: readonly TechnicalRegulationCandidate[]): TechnicalRegulationCandidate[] {
  const byDocNum = new Map<string, TechnicalRegulationCandidate>();
  const byFsaId = new Map<number, TechnicalRegulationCandidate>();
  for (const candidate of candidates) {
    const existing = byDocNum.get(candidate.docNum);
    if (existing) assertSameRegulation(existing, candidate);
    if (candidate.fsaId !== null) {
      const identified = byFsaId.get(candidate.fsaId);
      if (identified) assertSameRegulation(identified, candidate);
      byFsaId.set(candidate.fsaId, candidate);
    }
    byDocNum.set(candidate.docNum, {
      fsaId: existing?.fsaId ?? candidate.fsaId,
      docNum: candidate.docNum,
      name: existing?.name ?? candidate.name,
    });
  }
  return [...byDocNum.values()];
}
