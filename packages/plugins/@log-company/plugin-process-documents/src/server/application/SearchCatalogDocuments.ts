/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import {
  catalogNodeKey,
  catalogNodeTitle,
  catalogSearchMaxLength,
  catalogSearchMinLength,
  catalogSearchPageSize,
  type CatalogFileLocation,
  type CatalogSearchHit,
  type CatalogSearchRequest,
  type CatalogSearchResponse,
} from '../../contracts/documentCatalog';
import { documentRecordId } from '../../contracts/processDocuments';
import { ProcessDocumentsError } from '../domain/documents/DocumentErrors';
import type { DocumentActor } from './ports/ProcessDocumentsRepository';

type SearchSource = 'scoped' | 'folder' | 'attachment';
export interface CatalogSearchCursor {
  source: SearchSource;
  id: string;
}

export interface CatalogSearchCursorCodec {
  encode(position: string, scope: string): string;
  decode(token: string, scope: string): string | undefined;
}

const maxCursorLength = 128;
const batchSize = 64;
const maxCandidates = 4 * batchSize;

export interface CatalogSearchCandidate extends CatalogSearchCursor {
  title: string;
  createdAt?: string;
  file_size?: number;
  author?: string;
}

export interface CatalogSearchReader {
  candidates(query: string, cursor: CatalogSearchCursor | undefined, limit: number): Promise<CatalogSearchCandidate[]>;
  locations(candidate: CatalogSearchCandidate): Promise<CatalogFileLocation[]>;
}

function invalidSearch(): never {
  throw new ProcessDocumentsError('INVALID_DOCUMENT_SEARCH', 'Проверьте параметры поиска файлов.');
}

export function parseCatalogSearch(values: Record<string, unknown>): CatalogSearchRequest {
  const { query, path, folderId, cursor } = values;
  if (typeof query !== 'string' || query.length > catalogSearchMaxLength) invalidSearch();
  if (!Array.isArray(path) || path.length > 12 || !path.every((key) => typeof key === 'string' && key.length <= 100)) {
    invalidSearch();
  }
  if (folderId !== undefined && !documentRecordId(folderId)) invalidSearch();
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > maxCursorLength)) invalidSearch();
  if (values.includeFolders !== undefined && typeof values.includeFolders !== 'boolean') invalidSearch();
  if (values.includeFolders && (path.length || folderId !== undefined)) invalidSearch();
  return {
    query,
    path,
    ...(values.includeFolders === true && { includeFolders: true }),
    folderId: documentRecordId(folderId),
    cursor: typeof cursor === 'string' ? cursor : undefined,
  };
}

function parseCursor(cursor: string | undefined): CatalogSearchCursor | undefined {
  if (!cursor) return;
  const [source, id, extra] = cursor.split(':');
  if (
    extra !== undefined ||
    (source !== 'scoped' && source !== 'attachment' && source !== 'folder') ||
    !documentRecordId(id)
  )
    invalidSearch();
  return { source, id };
}

function matchesLocation(location: CatalogFileLocation, request: CatalogSearchRequest): boolean {
  const keys = location.nodes.map(catalogNodeKey);
  const scope = request.path;
  const matchesPath =
    !scope.length || keys.some((_, index) => scope.every((key, offset) => keys[index + offset] === key));
  return matchesPath && (!request.folderId || location.folders.some(({ id }) => id === request.folderId));
}

export class SearchCatalogDocuments {
  constructor(
    private readonly readerFor: (actor: DocumentActor, request: CatalogSearchRequest) => CatalogSearchReader,
    private readonly cursorCodec: CatalogSearchCursorCodec,
  ) {}

  async execute(request: CatalogSearchRequest, actor: DocumentActor): Promise<CatalogSearchResponse> {
    const query = request.query.trim();
    if (
      query.length < catalogSearchMinLength ||
      query.length > catalogSearchMaxLength ||
      Array.from(query).some((character) => character.charCodeAt(0) < 32)
    ) {
      invalidSearch();
    }
    const reader = this.readerFor(actor, request);
    const rows: CatalogSearchHit[] = [];
    const cursorScope = JSON.stringify([
      actor.userId,
      actor.roles,
      query,
      request.path,
      request.folderId,
      ...(request.includeFolders ? ['folders'] : []),
    ]);
    const terms = request.includeFolders
      ? query
          .toLowerCase()
          .split(/[\s/]+/)
          .filter(Boolean)
      : [];
    const inputCursor = request.cursor;
    // Previously issued cursors contained only the ID of a visible result.
    const cursorPosition = inputCursor?.includes(':')
      ? inputCursor
      : inputCursor && this.cursorCodec.decode(inputCursor, cursorScope);
    if (inputCursor && !cursorPosition) invalidSearch();
    let cursor = parseCursor(cursorPosition);
    let remaining = maxCandidates;
    while (remaining > 0) {
      const limit = Math.min(batchSize, remaining);
      const candidates = await reader.candidates(query, cursor, limit);
      for (const candidate of candidates) {
        const locations = (await reader.locations(candidate)).filter((item) => {
          if (!matchesLocation(item, request)) return false;
          if (!request.includeFolders) return true;
          const path = [
            ...item.nodes.map(catalogNodeTitle),
            ...item.folders.map((entry) => entry.title),
            candidate.title,
          ]
            .join(' ')
            .toLowerCase();
          return terms.every((term) => path.includes(term));
        });
        const [location] = locations;
        if (location && rows.length === catalogSearchPageSize && cursor) {
          return { rows, next: this.cursorCodec.encode(`${cursor.source}:${cursor.id}`, cursorScope) };
        }
        cursor = candidate;
        if (!location) continue;
        const { id, title, createdAt, file_size, author } = candidate;
        const otherCompanies: CatalogFileLocation[] = [];
        if (request.includeFolders && locations.length > 1) {
          const seen = new Set<string>();
          for (const item of locations) {
            const company = item.nodes[0];
            if (company?.type !== 'company' || seen.has(String(company.company.id))) continue;
            seen.add(String(company.company.id));
            if (item !== location) otherCompanies.push(item);
          }
        }
        rows.push({
          id,
          title,
          createdAt,
          file_size,
          author,
          ...location,
          ...(otherCompanies.length && { otherCompanies }),
        });
      }
      if (candidates.length < limit) return { rows };
      remaining -= candidates.length;
    }
    if (cursor) return { rows, next: this.cursorCodec.encode(`${cursor.source}:${cursor.id}`, cursorScope) };
    return { rows };
  }
}
