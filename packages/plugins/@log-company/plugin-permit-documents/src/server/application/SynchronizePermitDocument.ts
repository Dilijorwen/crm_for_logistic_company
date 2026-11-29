/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  buildPermitDocumentName,
  InvalidRegistryDocumentError,
  validateRegistryDocument,
  type RegistryDocument,
} from '../domain/permit-document/RegistryDocument';
import { RegistryError } from '../domain/permit-document/RegistryErrors';
import type {
  PermitDocumentIdentity,
  PermitDocumentRepository,
  TechnicalRegulationCandidate,
} from './ports/PermitDocumentRepository';
import type { FsaTechnicalRegulationCatalog, PermitRegistryGateway } from './ports/PermitRegistryGateway';
import type { SyncClock, SyncLogger } from './ports/PermitDocumentSyncSupport';

export type SynchronizePermitDocumentResult = 'SUCCESS' | 'NOT_FOUND' | 'ERROR' | 'STALE' | 'MISSING' | 'NOT_REQUIRED';

export class SynchronizePermitDocument {
  private readonly activeSynchronizations = new Map<string, Promise<SynchronizePermitDocumentResult>>();

  constructor(
    private readonly repository: PermitDocumentRepository,
    private readonly registry: PermitRegistryGateway,
    private readonly clock: SyncClock,
    private readonly logger: SyncLogger,
    private readonly fsaTechnicalRegulations: FsaTechnicalRegulationCatalog,
  ) {}

  async execute(documentId: string): Promise<SynchronizePermitDocumentResult> {
    const activeSynchronization = this.activeSynchronizations.get(documentId);
    if (activeSynchronization) {
      return activeSynchronization;
    }
    const synchronization = this.synchronize(documentId).finally(() => {
      if (this.activeSynchronizations.get(documentId) === synchronization) {
        this.activeSynchronizations.delete(documentId);
      }
    });
    this.activeSynchronizations.set(documentId, synchronization);
    return synchronization;
  }

  private async synchronize(documentId: string): Promise<SynchronizePermitDocumentResult> {
    const snapshot = await this.repository.findById(documentId);
    if (!snapshot) {
      return 'MISSING';
    }
    if (snapshot.category === 'voluntary') return 'NOT_REQUIRED';
    const identity: PermitDocumentIdentity = {
      id: snapshot.id,
      title: snapshot.title,
      documentType: snapshot.documentType,
      category: snapshot.category,
    };
    const checkedAt = this.clock.now();

    try {
      const registryDocument = snapshot.externalId
        ? await this.registry.getByExternalId(snapshot.documentType, snapshot.externalId, snapshot.title)
        : await this.registry.findByTitle(snapshot.documentType, snapshot.title);
      if (!registryDocument) {
        if (snapshot.externalId) {
          const result = await this.repository.markError(identity, checkedAt, 'REGISTRY_RECORD_MISSING');
          return result === 'UPDATED' ? 'ERROR' : result;
        }
        const result = await this.repository.markNotFound(identity, checkedAt);
        return result === 'UPDATED' ? 'NOT_FOUND' : result;
      }

      this.validateIdentity(identity, registryDocument);
      validateRegistryDocument(registryDocument);
      const name = buildPermitDocumentName(
        identity.title,
        registryDocument.documentType,
        registryDocument.validFrom,
        registryDocument.validUntil,
      );
      const regulations = await this.resolveTechnicalRegulations(registryDocument);
      const result = await this.repository.applySuccess(identity, registryDocument, name, regulations, checkedAt);
      if (result === 'UPDATED') {
        this.logger.info('Permit document synchronized.', { documentId });
        return 'SUCCESS';
      }
      return result;
    } catch (error) {
      const errorCode = this.safeErrorCode(error);
      this.logger.warn('Permit document synchronization failed.', { documentId, errorCode });
      const result = await this.repository.markError(identity, checkedAt, errorCode);
      return result === 'UPDATED' ? 'ERROR' : result;
    }
  }

  private validateIdentity(identity: PermitDocumentIdentity, document: RegistryDocument): void {
    if (document.documentType !== identity.documentType || document.documentName.trim() !== identity.title.trim()) {
      throw new InvalidRegistryDocumentError('Registry document identity does not match the requested document.');
    }
  }

  private async resolveTechnicalRegulations(document: RegistryDocument): Promise<TechnicalRegulationCandidate[]> {
    const candidates: TechnicalRegulationCandidate[] = [];
    const fsaIds = new Set<number>();
    for (const reference of document.technicalRegulations) {
      if ('fsaId' in reference) {
        fsaIds.add(reference.fsaId);
      } else {
        candidates.push({ fsaId: null, ...reference });
      }
    }
    if (fsaIds.size === 0) {
      return candidates;
    }

    const existing = await this.repository.findTechnicalRegulationsByFsaIds([...fsaIds]);
    candidates.push(...existing.map((item) => ({ fsaId: item.fsaId, docNum: item.docNum, name: item.name })));
    const existingIds = new Set(existing.map((item) => item.fsaId));
    const missingIds = [...fsaIds].filter((fsaId) => !existingIds.has(fsaId));
    if (missingIds.length === 0) {
      return candidates;
    }

    const resolved = await this.fsaTechnicalRegulations.getTechnicalRegulations(missingIds);
    const resolvedIds = new Set(resolved.map((item) => item.fsaId));
    if (missingIds.some((fsaId) => !resolvedIds.has(fsaId))) {
      throw new RegistryError('INVALID_REGISTRY_RESPONSE', 'FSA did not resolve every technical regulation.', false);
    }
    candidates.push(...resolved);
    return candidates;
  }

  private safeErrorCode(error: unknown): string {
    if (error instanceof RegistryError) {
      return error.code;
    }
    if (error instanceof InvalidRegistryDocumentError) {
      return 'INVALID_REGISTRY_RESPONSE';
    }
    this.logger.error('Unexpected permit document synchronization error.', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return 'INTERNAL_SYNC_ERROR';
  }
}
