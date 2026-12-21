/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { PermitDocumentType } from '../../domain/permit-document/PermitDocumentPolicy';
import {
  InvalidRegistryDocumentError,
  mapFsaStatus,
  type RegistryDocument,
  type RegistryDocumentStatus,
} from '../../domain/permit-document/RegistryDocument';
import { parseGostStandards } from '../../domain/permit-document/TechnicalRegulationParser';
import { asArray, asRecord, numberValue, stringValue } from './RegistryValueReader';

export class FsaResponseParser {
  findExactSearchId(body: unknown, title: string): string | null {
    const exactItem = this.findExactSearchItem(body, title);
    if (!exactItem) {
      return null;
    }
    const id = numberValue(exactItem.id);
    if (id === null) {
      throw new InvalidRegistryDocumentError('FSA search result ID is missing.');
    }
    return String(id);
  }

  parseSearchStatus(documentType: PermitDocumentType, body: unknown, title: string): RegistryDocumentStatus | null {
    const item = this.findExactSearchItem(body, title);
    if (!item) {
      return null;
    }
    const externalId = numberValue(item.id);
    const statusId = numberValue(item.idStatus);
    const status = statusId === null ? null : mapFsaStatus(statusId);
    if (externalId === null || status === null) {
      throw new InvalidRegistryDocumentError('FSA search result identifiers or status are invalid.');
    }
    return {
      externalId: String(externalId),
      externalStatus: String(statusId),
      documentName: stringValue(item.number) || '',
      documentType,
      status,
    };
  }

  parseCard(documentType: PermitDocumentType, body: unknown): RegistryDocument {
    const card = asRecord(body);
    const statusId = numberValue(card.idStatus);
    const status = statusId === null ? null : mapFsaStatus(statusId);
    if (status === null) {
      throw new InvalidRegistryDocumentError('FSA returned an unsupported document status.');
    }
    const declaration = documentType === 'declaration_of_conformity';
    const externalId = numberValue(declaration ? card.idDeclaration : card.idCertificate);
    const identifications = asArray(asRecord(card.product).identifications).map(asRecord);
    const manufacturer = asRecord(card.manufacturer);
    const regulationIds = card.idTechnicalReglaments;
    if (
      externalId === null ||
      !Array.isArray(regulationIds) ||
      !regulationIds.every((value: unknown): value is number => (numberValue(value) ?? 0) > 0)
    ) {
      throw new InvalidRegistryDocumentError('FSA card identifiers are missing or invalid.');
    }

    return {
      externalId: String(externalId),
      externalStatus: String(statusId),
      documentName: stringValue(card.number) || '',
      documentType,
      validFrom: stringValue(declaration ? card.declRegDate : card.certRegDate) || '',
      validUntil: this.normalizeDate(stringValue(declaration ? card.declEndDate : card.certEndDate)),
      status,
      productInformation: identifications
        .map((item) => stringValue(item.name))
        .filter((name): name is string => name !== null)
        .join('\n'),
      manufacturerName: stringValue(manufacturer.fullName),
      manufacturerAddress:
        Array.from(
          new Set(
            asArray(manufacturer.addresses)
              .map((address) => stringValue(asRecord(address).fullAddress))
              .filter((address): address is string => address !== null),
          ),
        ).join('\n') || null,
      // Карточка с ТР может содержать и вспомогательные ГОСТы. В справочник попадают только ТР.
      technicalRegulations: regulationIds.length
        ? regulationIds.map((fsaId) => ({ fsaId }))
        : this.productStandards(identifications),
    };
  }

  private findExactSearchItem(body: unknown, title: string): Record<string, unknown> | null {
    const items = asRecord(body).items;
    if (!Array.isArray(items)) {
      throw new InvalidRegistryDocumentError('FSA search response has no items array.');
    }
    const documentNumber = title.trim();
    return items.map(asRecord).find((item) => stringValue(item.number) === documentNumber) ?? null;
  }

  private productStandards(identifications: Record<string, unknown>[]) {
    const standards = identifications.flatMap((item) => {
      const entries = item.standards ?? [];
      if (!Array.isArray(entries)) {
        throw new InvalidRegistryDocumentError('FSA product standards must be an array.');
      }
      return entries.map((value: unknown) => {
        const standard = asRecord(value);
        return { designation: stringValue(standard.designation), name: stringValue(standard.name) };
      });
    });
    return parseGostStandards(standards);
  }

  parseTechnicalRegulations(body: unknown): Array<{ fsaId: number; docNum: string; name: string | null }> {
    return asArray(asRecord(body).validationFormNormDoc).map((value) => {
      const record = asRecord(value);
      const fsaId = numberValue(record.id);
      const docNum = stringValue(record.docNum);
      if (fsaId === null || !docNum) {
        throw new InvalidRegistryDocumentError('FSA technical regulation response is incomplete.');
      }
      return { fsaId, docNum, name: stringValue(record.name) };
    });
  }

  private normalizeDate(value: string | null): string | null {
    if (value === null) {
      return null;
    }
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (isoMatch) {
      return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    }
    const localizedMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
    return localizedMatch ? `${localizedMatch[3]}-${localizedMatch[2]}-${localizedMatch[1]}` : value;
  }
}
