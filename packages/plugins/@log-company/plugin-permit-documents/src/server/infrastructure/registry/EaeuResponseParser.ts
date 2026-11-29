/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  InvalidRegistryDocumentError,
  mapEaeuStatus,
  type RegistryDocument,
  type RegistryDocumentStatus,
} from '../../domain/permit-document/RegistryDocument';
import { parseTechnicalRegulations } from '../../domain/permit-document/TechnicalRegulationParser';
import { asArray, asRecord, stringValue } from './RegistryValueReader';

export class EaeuResponseParser {
  findExactSearchId(body: unknown, title: string): string | null {
    const exactItem = this.findExactSearchItem(body, title);
    return exactItem ? this.readId(exactItem) : null;
  }

  parseSearchStatus(body: unknown, title: string): RegistryDocumentStatus | null {
    const item = this.findExactSearchItem(body, title);
    return item ? this.readStatus(item, asRecord(item.data)) : null;
  }

  parseCard(body: unknown): RegistryDocument {
    const card = asRecord(body);
    const data = asRecord(card.data);
    const technicalRegulationTexts = asArray(data.DOC_GIGHARK)
      .map((value) => stringValue(asRecord(asRecord(value).sourceData).DOC_GIGHARK_NAME))
      .filter((value): value is string => value !== null);

    return {
      ...this.readStatus(card, data),
      validFrom: stringValue(data.DATE_DOC) || '',
      validUntil: null,
      productInformation: stringValue(data.NAME_PROD) || '',
      manufacturerName: stringValue(data.FIRMMADE_NAME),
      manufacturerAddress: stringValue(data.FIRMMADE_ADDR),
      technicalRegulations: parseTechnicalRegulations(technicalRegulationTexts),
    };
  }

  private readStatus(item: Record<string, unknown>, data: Record<string, unknown>): RegistryDocumentStatus {
    const externalStatus = stringValue(asRecord(data.STATUS).name);
    const status = mapEaeuStatus(externalStatus);
    if (status === null) {
      throw new InvalidRegistryDocumentError('EAEU returned an unsupported document status.');
    }
    return {
      externalId: this.readId(item),
      externalStatus,
      documentName: stringValue(data.NUMB_DOC) || '',
      documentType: 'state_registration_certificate',
      status,
    };
  }

  private readId(item: Record<string, unknown>): string {
    const id = stringValue(item.id);
    if (!id) {
      throw new InvalidRegistryDocumentError('EAEU document ID is missing.');
    }
    return id;
  }

  private findExactSearchItem(body: unknown, title: string): Record<string, unknown> | null {
    if (!Array.isArray(body)) {
      throw new InvalidRegistryDocumentError('EAEU search response is not an array.');
    }
    const documentNumber = title.trim();
    return body.map(asRecord).find((item) => stringValue(asRecord(item.data).NUMB_DOC) === documentNumber) ?? null;
  }
}
