/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

export const MINIMUM_SEARCH_LENGTH = 3;
export const SEARCH_DEBOUNCE_MS = 325;
const SEARCH_ACTION = 'searchCurrentCollection';
const DEFAULT_ACTION = 'list';

interface SearchResourceResult {
  data: unknown[];
  meta?: Record<string, unknown>;
}

export interface IndexedSearchTableResource {
  getRequestOptions(): { params?: Record<string, unknown> };
  getRequestParameter(key: string): unknown;
  addRequestParameter(key: string, value: unknown): IndexedSearchTableResource;
  removeRequestParameter(key: string): IndexedSearchTableResource;
  setRefreshAction(actionName: string): void;
  setPage(page: number): unknown;
  setSelectedRows?(rows: unknown[]): unknown;
  on?(event: string, handler: () => void): void;
  off?(event: string, handler: () => void): void;
  setData(data: unknown[]): IndexedSearchTableResource;
  setMeta(meta?: Record<string, unknown>): IndexedSearchTableResource;
  runAction(actionName: string, options: Record<string, unknown>): Promise<SearchResourceResult>;
  refreshSearch?(): Promise<void>;
}

export interface SearchStateListener {
  (state: { loading: boolean; error?: unknown }): void;
}

interface TableIndexedSearchOptions {
  searchableFieldNames?: string[];
}

export function normalizeSearchInput(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function configureSearchQuery(
  resource: IndexedSearchTableResource,
  value: string,
  searchableFieldNames?: string[],
): boolean {
  const term = normalizeSearchInput(value);
  const active = term.length >= MINIMUM_SEARCH_LENGTH;
  resource.setRefreshAction(active ? SEARCH_ACTION : DEFAULT_ACTION);
  if (active) resource.addRequestParameter('searchTerm', term);
  else resource.removeRequestParameter('searchTerm');
  if (active && searchableFieldNames) {
    resource.addRequestParameter('searchFields', JSON.stringify(searchableFieldNames));
  } else resource.removeRequestParameter('searchFields');
  resource.setPage(1);
  return active;
}

function isCanceledRequest(error: unknown): boolean {
  if (error instanceof Error) {
    return error.name === 'CanceledError' || error.message.toLowerCase().includes('cancel');
  }
  if (error === null || typeof error !== 'object' || Array.isArray(error)) {
    return false;
  }
  const candidate = error as Record<string, unknown>;
  return (
    candidate.code === 'ERR_CANCELED' ||
    candidate.name === 'CanceledError' ||
    (typeof candidate.message === 'string' && candidate.message.toLowerCase().includes('cancel'))
  );
}

export class TableIndexedSearchController {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private requestSequence = 0;
  private listRestoration?: 'loading' | 'failed';
  private displayedQuery: string;

  constructor(
    private readonly resource: IndexedSearchTableResource,
    private readonly onStateChange: SearchStateListener,
    private readonly debounceMs = SEARCH_DEBOUNCE_MS,
    private readonly options: TableIndexedSearchOptions = {},
  ) {
    this.displayedQuery = this.rowQuery();
  }

  schedule(value: string): void {
    this.clearTimer();
    const term = normalizeSearchInput(value);
    if (term.length < MINIMUM_SEARCH_LENGTH) {
      this.clearSearch().catch(() => undefined);
      return;
    }
    this.timer = setTimeout(() => {
      this.refresh(term).catch(() => undefined);
    }, this.debounceMs);
  }

  async submit(value: string): Promise<void> {
    this.clearTimer();
    const term = normalizeSearchInput(value);
    if (term.length < MINIMUM_SEARCH_LENGTH) {
      await this.clearSearch();
      return;
    }
    await this.refresh(term);
  }

  async clearSearch(): Promise<void> {
    this.clearTimer();
    const activeSearchTerm = this.resource.getRequestParameter('searchTerm');
    const hadSearch = typeof activeSearchTerm === 'string' && activeSearchTerm.length >= MINIMUM_SEARCH_LENGTH;
    if (this.listRestoration === 'loading') return;
    if (!hadSearch && this.listRestoration !== 'failed') {
      this.onStateChange({ loading: false });
      return;
    }
    await this.refresh('');
  }

  observeFilters(): void {
    this.resource.on?.('refresh', this.checkQuery);
  }

  private rowQuery(): string {
    return JSON.stringify(
      ['filter', 'filterByTk', 'searchTerm', 'searchFields'].map((key) => this.resource.getRequestParameter(key)),
    );
  }

  private readonly checkQuery = () => {
    const query = this.rowQuery();
    if (query !== this.displayedQuery) this.resource.setSelectedRows?.([]);
    this.displayedQuery = query;
  };

  dispose(): void {
    this.resource.off?.('refresh', this.checkQuery);
    this.clearTimer();
    this.invalidateActiveRequest();
  }

  prepareTemplateSearch(value: string): boolean {
    this.clearTimer();
    this.invalidateActiveRequest();
    this.listRestoration = undefined;
    const hasSearch = configureSearchQuery(this.resource, value, this.options.searchableFieldNames);
    this.onStateChange({ loading: false });
    return hasSearch;
  }

  private async refresh(term: string): Promise<void> {
    const sequence = ++this.requestSequence;
    const hasSearch = configureSearchQuery(this.resource, term, this.options.searchableFieldNames);
    this.listRestoration = hasSearch ? undefined : 'loading';
    this.onStateChange({ loading: true });
    try {
      if (this.resource.refreshSearch) {
        await this.resource.refreshSearch();
      } else {
        const result = await this.resource.runAction(hasSearch ? SEARCH_ACTION : DEFAULT_ACTION, {
          method: 'get',
          params: { ...this.resource.getRequestOptions().params },
        });
        if (sequence !== this.requestSequence) return;
        this.resource.setData(result.data).setMeta(result.meta);
      }
      if (sequence !== this.requestSequence) return;
      this.checkQuery();
      this.listRestoration = undefined;
      this.onStateChange({ loading: false });
    } catch (error) {
      if (sequence !== this.requestSequence) return;
      const canceled = isCanceledRequest(error);
      if (hasSearch && !canceled) configureSearchQuery(this.resource, '');
      if (!hasSearch || !canceled) this.listRestoration = 'failed';
      if (canceled) this.onStateChange({ loading: false });
      else this.onStateChange({ loading: false, error });
    }
  }

  private invalidateActiveRequest(): void {
    this.requestSequence += 1;
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
