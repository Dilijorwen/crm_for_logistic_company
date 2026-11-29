/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { PermitRegistryGateway } from '../../application/ports/PermitRegistryGateway';
import type { PermitDocumentType } from '../../domain/permit-document/PermitDocumentPolicy';
import type { RegistryDocument, RegistryDocumentStatus } from '../../domain/permit-document/RegistryDocument';
import { RegistryError } from '../../domain/permit-document/RegistryErrors';

export interface PermitRegistrySource extends PermitRegistryGateway {
  supports(documentType: PermitDocumentType, title: string): boolean;
}

export class CompositePermitRegistryGateway implements PermitRegistryGateway {
  constructor(private readonly sources: readonly PermitRegistrySource[]) {}

  async findByTitle(documentType: PermitDocumentType, title: string): Promise<RegistryDocument | null> {
    return this.sourceFor(documentType, title).findByTitle(documentType, title);
  }

  async findStatusByTitle(documentType: PermitDocumentType, title: string): Promise<RegistryDocumentStatus | null> {
    return this.sourceFor(documentType, title).findStatusByTitle(documentType, title);
  }

  async getByExternalId(
    documentType: PermitDocumentType,
    externalId: string,
    title: string,
  ): Promise<RegistryDocument | null> {
    return this.sourceFor(documentType, title).getByExternalId(documentType, externalId, title);
  }

  private sourceFor(documentType: PermitDocumentType, title: string): PermitRegistrySource {
    // The same document must always use the same source because saved IDs belong to that registry.
    const source = this.sources.find((candidate) => candidate.supports(documentType, title));
    if (!source) {
      throw new RegistryError('REGISTRY_NOT_CONFIGURED', 'No registry source supports this document.', false);
    }
    return source;
  }
}
