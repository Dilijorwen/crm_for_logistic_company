/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { PermitDocumentType } from '../../domain/permit-document/PermitDocumentPolicy';
import type { RegistryDocument, RegistryDocumentStatus } from '../../domain/permit-document/RegistryDocument';
import { RegistryError } from '../../domain/permit-document/RegistryErrors';
import type {
  FsaTechnicalRegulationCatalog,
  FsaTechnicalRegulationDto,
} from '../../application/ports/PermitRegistryGateway';
import type { JsonHttpRequest, JsonHttpResponse, JsonHttpTransport } from '../http/JsonHttpTransport';
import { assertRegistryHttpSuccess } from '../http/RegistryHttp';
import type { PermitRegistrySource } from './CompositePermitRegistryGateway';
import { FsaAuthTokenProvider } from './FsaAuthTokenProvider';
import { FsaResponseParser } from './FsaResponseParser';

export class FsaPermitRegistryClient implements PermitRegistrySource, FsaTechnicalRegulationCatalog {
  constructor(
    private readonly transport: JsonHttpTransport,
    private readonly tokenProvider: FsaAuthTokenProvider,
    private readonly parser: FsaResponseParser,
    private readonly baseUrl: string,
  ) {}

  supports(documentType: PermitDocumentType): boolean {
    return documentType !== 'state_registration_certificate';
  }

  async findByTitle(documentType: PermitDocumentType, title: string): Promise<RegistryDocument | null> {
    const response = await this.search(documentType, title);
    const externalId = this.parser.findExactSearchId(response.body, title);
    if (!externalId) {
      return null;
    }
    const document = await this.getByExternalId(documentType, externalId);
    if (!document) {
      throw new RegistryError('REGISTRY_RECORD_MISSING', 'FSA search result has no card.', false);
    }
    return document;
  }

  async findStatusByTitle(documentType: PermitDocumentType, title: string): Promise<RegistryDocumentStatus | null> {
    const response = await this.search(documentType, title);
    return this.parser.parseSearchStatus(documentType, response.body, title);
  }

  private async search(documentType: PermitDocumentType, title: string): Promise<JsonHttpResponse> {
    const declaration = documentType === 'declaration_of_conformity';
    const response = await this.authorizedRequest({
      method: 'POST',
      url: `${this.documentEndpoint(documentType)}/get`,
      body: {
        size: 1,
        page: 0,
        filter: {
          columnsSearch: [
            declaration ? { name: 'number', search: title, type: 0 } : { column: 'number', search: title },
          ],
        },
      },
    });
    this.assertSuccess(response);
    return response;
  }

  async getByExternalId(documentType: PermitDocumentType, externalId: string): Promise<RegistryDocument | null> {
    const response = await this.authorizedRequest({
      method: 'GET',
      url: `${this.documentEndpoint(documentType)}/${encodeURIComponent(externalId)}`,
    });
    if (response.status === 404) {
      return null;
    }
    this.assertSuccess(response);
    const document = this.parser.parseCard(documentType, response.body);
    if (document.externalId !== externalId) {
      throw new RegistryError('INVALID_REGISTRY_RESPONSE', 'FSA card ID does not match the requested ID.', false);
    }
    return document;
  }

  async getTechnicalRegulations(fsaIds: readonly number[]): Promise<FsaTechnicalRegulationDto[]> {
    if (fsaIds.length === 0) {
      return [];
    }
    const response = await this.authorizedRequest({
      method: 'POST',
      url: `${this.baseUrl}/nsi/api/multi`,
      body: {
        items: {
          validationFormNormDoc: [{ id: [...fsaIds], fields: ['id', 'masterId', 'name', 'docNum'] }],
        },
      },
    });
    this.assertSuccess(response);
    return this.parser.parseTechnicalRegulations(response.body);
  }

  private documentEndpoint(documentType: PermitDocumentType): string {
    if (documentType === 'state_registration_certificate') {
      throw new RegistryError('REGISTRY_NOT_CONFIGURED', 'FSA does not support this document type.', false);
    }
    return documentType === 'declaration_of_conformity'
      ? `${this.baseUrl}/api/v1/rds/common/declarations`
      : `${this.baseUrl}/api/v1/rss/common/certificates`;
  }

  private async authorizedRequest(request: JsonHttpRequest): Promise<JsonHttpResponse> {
    let token = await this.tokenProvider.getToken();
    let response = await this.transport.request({
      ...request,
      headers: { ...request.headers, Authorization: `Bearer ${token}` },
    });
    if (response.status !== 401) {
      return response;
    }
    token = await this.tokenProvider.getToken(true);
    response = await this.transport.request({
      ...request,
      headers: { ...request.headers, Authorization: `Bearer ${token}` },
    });
    return response;
  }

  private assertSuccess(response: JsonHttpResponse): void {
    if (response.status === 401 || response.status === 403) {
      throw new RegistryError('REGISTRY_AUTHENTICATION_FAILED', 'FSA authorization failed.', false);
    }
    assertRegistryHttpSuccess(response.status, 'FSA request');
  }
}
