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
import type { TextHttpTransport } from '../http/TextHttpTransport';
import { assertRegistryHttpSuccess } from '../http/RegistryHttp';
import type { PermitRegistrySource } from './CompositePermitRegistryGateway';
import { SwisResponseParser, type SwisPermitDocumentType } from './SwisResponseParser';

const SEARCH_PATHS: Record<SwisPermitDocumentType, string> = {
  declaration_of_conformity: '/Registry/DeclarationOfConformity',
  certificate_of_conformity: '/Registry/CertificateOfConformity',
};
const REQUEST_HEADERS = {
  'Accept-Language': 'ru-RU,ru;q=0.9',
  'User-Agent': 'LogCompanyPermitDocuments/1.0',
};

export class SwisPermitRegistryClient implements PermitRegistrySource {
  constructor(
    private readonly transport: TextHttpTransport,
    private readonly parser: SwisResponseParser,
    private readonly baseUrl: string,
  ) {}

  supports(documentType: PermitDocumentType, title: string): boolean {
    return documentType !== 'state_registration_certificate' && /(?:^|[\s./-])KG(?=\s*\d|[\s./-]|$)/iu.test(title);
  }

  async findByTitle(documentType: PermitDocumentType, title: string): Promise<RegistryDocument | null> {
    return this.findDocument(documentType, title);
  }

  async findStatusByTitle(documentType: PermitDocumentType, title: string): Promise<RegistryDocumentStatus | null> {
    const search = await this.search(documentType, title);
    return this.parser.parseSearchStatus(search.html, title, search.documentType);
  }

  async getByExternalId(
    documentType: PermitDocumentType,
    externalId: string,
    title: string,
  ): Promise<RegistryDocument | null> {
    return this.findDocument(documentType, title, externalId);
  }

  private async findDocument(
    documentType: PermitDocumentType,
    title: string,
    externalId?: string,
  ): Promise<RegistryDocument | null> {
    const search = await this.search(documentType, title);
    const summary = this.parser.parseSearch(search.html, title, search.documentType);
    if (!summary) {
      return null;
    }
    if (externalId && summary.externalId.toLowerCase() !== externalId.toLowerCase()) {
      throw new RegistryError('INVALID_REGISTRY_RESPONSE', 'SWIS search result ID does not match the saved ID.', false);
    }

    const response = await this.transport.request({
      method: 'GET',
      url: `${this.baseUrl}/Doc/${encodeURIComponent(summary.externalId)}`,
      headers: REQUEST_HEADERS,
    });
    if (response.status === 404) {
      throw new RegistryError('REGISTRY_RECORD_MISSING', 'SWIS search result has no card.', false);
    }
    assertRegistryHttpSuccess(response.status, 'SWIS document request');
    return { ...summary, ...this.parser.parseCard(response.body) };
  }

  private async search(
    documentType: PermitDocumentType,
    title: string,
  ): Promise<{ html: string; documentType: SwisPermitDocumentType }> {
    if (documentType === 'state_registration_certificate') {
      throw new RegistryError('REGISTRY_NOT_CONFIGURED', 'SWIS does not support this document type.', false);
    }
    const query = new URLSearchParams({
      RegisterNumber: title,
      Status: 'Все',
      Agency: 'Все',
      Manufacturer: '',
      RegisterDateFrom: '',
      RegisterDateTo: '',
      EndDateFrom: '',
      EndDateTo: '',
      Declarant: '',
      GoodsHsCode: '',
      GoodsName: '',
      submitButton: 'Найти',
      PageNumber: '1',
    });
    const response = await this.transport.request({
      method: 'GET',
      url: `${this.baseUrl}${SEARCH_PATHS[documentType]}?${query.toString()}`,
      headers: REQUEST_HEADERS,
    });
    assertRegistryHttpSuccess(response.status, 'SWIS search request');
    return { html: response.body, documentType };
  }
}
