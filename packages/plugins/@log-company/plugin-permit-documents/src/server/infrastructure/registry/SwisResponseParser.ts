/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Parser } from 'htmlparser2';
import {
  InvalidRegistryDocumentError,
  mapSwisStatus,
  type RegistryDocument,
  type RegistryDocumentStatus,
} from '../../domain/permit-document/RegistryDocument';
import { parseTechnicalRegulations } from '../../domain/permit-document/TechnicalRegulationParser';

interface HtmlCell {
  kind: 'td' | 'th';
  text: string;
  links: string[];
}

interface HtmlRow {
  cells: HtmlCell[];
}

interface HtmlRowsResult {
  tableFound: boolean;
  rows: HtmlRow[];
}

type SwisSearchResult = Omit<RegistryDocument, 'manufacturerName' | 'manufacturerAddress' | 'technicalRegulations'>;
type SwisCardDetails = Pick<RegistryDocument, 'manufacturerName' | 'manufacturerAddress' | 'technicalRegulations'>;

export type SwisPermitDocumentType = 'declaration_of_conformity' | 'certificate_of_conformity';

interface SearchColumnNames {
  status: string;
  validFrom: string;
}

const UUID_PATH_PATTERN = /^\/Doc\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/iu;
const SEARCH_FORM_PATTERN = /<form\b[^>]*\bid=["']parameters-form["']/iu;
const SEARCH_COLUMN_NAMES: Record<SwisPermitDocumentType, SearchColumnNames> = {
  declaration_of_conformity: {
    status: 'статус декларации',
    validFrom: 'дата регистрации',
  },
  certificate_of_conformity: {
    status: 'статус сертификата',
    validFrom: 'дата начала действия',
  },
};
const MONTH_NUMBERS: Record<string, string> = {
  январ: '01',
  феврал: '02',
  март: '03',
  апрел: '04',
  май: '05',
  мая: '05',
  июн: '06',
  июл: '07',
  август: '08',
  сентябр: '09',
  октябр: '10',
  ноябр: '11',
  декабр: '12',
};

export class SwisResponseParser {
  parseSearch(html: string, title: string, documentType: SwisPermitDocumentType): SwisSearchResult | null {
    const match = this.findSearchResult(html, title, documentType);
    if (!match) {
      return null;
    }
    const { columns, entry } = match;
    const productIndex = this.requiredColumn(columns, 'сведения о продукции');
    const validFromIndex = this.requiredColumn(columns, SEARCH_COLUMN_NAMES[documentType].validFrom);
    const validUntilIndex = this.requiredColumn(columns, 'дата окончания действия');
    if (!entry) {
      return null;
    }
    const { document, row } = entry;
    return {
      ...document,
      validFrom: this.parseDate(this.cellText(row, validFromIndex, 'registration date')),
      validUntil: this.parseNullableDate(row.cells[validUntilIndex]?.text || ''),
      productInformation: this.cellText(row, productIndex, 'product information'),
    };
  }

  parseSearchStatus(html: string, title: string, documentType: SwisPermitDocumentType): RegistryDocumentStatus | null {
    return this.findSearchResult(html, title, documentType)?.entry?.document ?? null;
  }

  private findSearchResult(
    html: string,
    title: string,
    documentType: SwisPermitDocumentType,
  ): { columns: ReadonlyMap<string, number>; entry: { document: RegistryDocumentStatus; row: HtmlRow } | null } | null {
    const result = this.readRows(html, 'reportTable');
    if (!result.tableFound) {
      if (SEARCH_FORM_PATTERN.test(html)) {
        return null;
      }
      throw new InvalidRegistryDocumentError('SWIS search response does not contain the registry form.');
    }
    const headerRow = result.rows.find((row) => row.cells.some((cell) => cell.kind === 'th'));
    if (!headerRow) {
      throw new InvalidRegistryDocumentError('SWIS search table has no header row.');
    }
    const columns = new Map(headerRow.cells.map((cell, index) => [cell.text.toLocaleLowerCase('ru-RU'), index]));
    const documentNameIndex = this.requiredColumn(columns, 'регистрационный номер');
    const statusIndex = this.requiredColumn(columns, SEARCH_COLUMN_NAMES[documentType].status);
    const documentLinkIndex = this.requiredColumn(columns, 'показать документ');
    const documentNumber = this.normalizeText(title);
    const row = result.rows.find(
      (candidate) =>
        candidate.cells.every((cell) => cell.kind === 'td') &&
        candidate.cells[documentNameIndex]?.text === documentNumber,
    );
    if (!row) {
      return { columns, entry: null };
    }
    const externalStatus = this.cellText(row, statusIndex, 'status');
    const status = mapSwisStatus(externalStatus);
    if (status === null) {
      throw new InvalidRegistryDocumentError('SWIS returned an unsupported document status.');
    }
    const externalId = row.cells[documentLinkIndex]?.links
      .map((link) => UUID_PATH_PATTERN.exec(link)?.[1])
      .find(Boolean);
    if (!externalId) {
      throw new InvalidRegistryDocumentError('SWIS document UUID is missing.');
    }
    return {
      columns,
      entry: {
        document: {
          externalId,
          externalStatus,
          documentName: this.cellText(row, documentNameIndex, 'document number'),
          documentType,
          status,
        },
        row,
      },
    };
  }

  parseCard(html: string): SwisCardDetails {
    const { rows } = this.readRows(html);
    const manufacturerIndex = rows.findIndex(
      (row) => row.cells[0]?.text.toLocaleLowerCase('ru-RU').startsWith('полное наименование организации-изготовителя'),
    );
    const manufacturerRow = rows[manufacturerIndex];
    // The applicant and registration authority can use the same address label.
    const nextRow = manufacturerRow ? rows[manufacturerIndex + 1] : undefined;
    const addressRow = nextRow?.cells[0]?.text.toLocaleLowerCase('ru-RU').startsWith('юридический адрес')
      ? nextRow
      : undefined;
    const regulationCell = rows.find(
      (row) => row.cells[0]?.text.toLocaleLowerCase('ru-RU').startsWith('обозначение тр (нд) с указанием разделов'),
    )?.cells[1];
    if (!regulationCell) {
      throw new InvalidRegistryDocumentError('SWIS document card has no technical regulation field.');
    }
    return {
      manufacturerName: manufacturerRow?.cells[1]?.text || null,
      manufacturerAddress: addressRow?.cells[1]?.text || null,
      technicalRegulations: parseTechnicalRegulations([regulationCell.text]),
    };
  }

  private readRows(html: string, targetTableId?: string): HtmlRowsResult {
    const rows: HtmlRow[] = [];
    let tableFound = targetTableId === undefined;
    let targetTableDepth = targetTableId === undefined ? 1 : 0;
    let currentRow: HtmlRow | null = null;
    let currentCell: HtmlCell | null = null;
    const isCapturing = (): boolean => targetTableId === undefined || targetTableDepth > 0;
    const parser = new Parser(
      {
        onopentag: (name, attributes) => {
          if (name === 'table' && targetTableId !== undefined) {
            if (targetTableDepth > 0) {
              targetTableDepth += 1;
            } else if (attributes.id === targetTableId) {
              tableFound = true;
              targetTableDepth = 1;
            }
          }
          if (!isCapturing()) {
            return;
          }
          if (name === 'tr') {
            currentRow = { cells: [] };
          } else if ((name === 'td' || name === 'th') && currentRow) {
            currentCell = { kind: name, text: '', links: [] };
          } else if (name === 'a' && currentCell && typeof attributes.href === 'string') {
            currentCell.links.push(attributes.href);
          }
        },
        ontext: (text) => {
          if (isCapturing() && currentCell) {
            currentCell.text += text;
          }
        },
        onclosetag: (name) => {
          if (isCapturing()) {
            if ((name === 'td' || name === 'th') && currentRow && currentCell) {
              currentRow.cells.push({ ...currentCell, text: this.normalizeText(currentCell.text) });
              currentCell = null;
            } else if (name === 'tr' && currentRow) {
              if (currentRow.cells.length > 0) {
                rows.push(currentRow);
              }
              currentRow = null;
            }
          }
          if (name === 'table' && targetTableId !== undefined && targetTableDepth > 0) {
            targetTableDepth -= 1;
          }
        },
      },
      { decodeEntities: true },
    );
    parser.write(html);
    parser.end();
    return { tableFound, rows };
  }

  private requiredColumn(columns: ReadonlyMap<string, number>, name: string): number {
    const index = columns.get(name);
    if (index === undefined) {
      throw new InvalidRegistryDocumentError(`SWIS search table has no ${name} column.`);
    }
    return index;
  }

  private cellText(row: HtmlRow, index: number, field: string): string {
    const value = row.cells[index]?.text;
    if (!value) {
      throw new InvalidRegistryDocumentError(`SWIS ${field} is missing.`);
    }
    return value;
  }

  private parseNullableDate(value: string): string | null {
    return value.length === 0 || value === '-' ? null : this.parseDate(value);
  }

  private parseDate(value: string): string {
    const numeric = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/u.exec(value);
    if (numeric) {
      return `${numeric[3]}-${numeric[2].padStart(2, '0')}-${numeric[1].padStart(2, '0')}`;
    }
    const written = /^(\d{1,2})\s+([а-яё]+)\s+(\d{4})$/iu.exec(value);
    if (written) {
      const monthName = written[2].toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
      const month = Object.entries(MONTH_NUMBERS).find(([prefix]) => monthName.startsWith(prefix))?.[1];
      if (month) {
        return `${written[3]}-${month}-${written[1].padStart(2, '0')}`;
      }
    }
    throw new InvalidRegistryDocumentError('SWIS returned an invalid document date.');
  }

  private normalizeText(value: string): string {
    return value
      .replace(/\u00a0/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  }
}
