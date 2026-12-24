/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { MultiRecordResource, ResourceError } from '@nocobase/flow-engine';

export class TableViewResource extends MultiRecordResource {
  private refreshVersion = 0;
  private displayedQuery?: string;

  private rowQuery(): string {
    // NocoBase initializes filter with {} and sets it to undefined after removing the last group.
    return JSON.stringify([
      this.getSourceId(),
      this.getRequestParameter('filter') ?? {},
      this.getRequestParameter('filterByTk'),
      this.getRequestParameter('searchTerm'),
      this.getRequestParameter('searchFields'),
      this.getRequestParameter('workspaceTripOrder'),
    ]);
  }

  setSelectedRows(rows: unknown[]) {
    if (rows.length && this.displayedQuery === undefined) this.displayedQuery = this.rowQuery();
    return super.setSelectedRows(rows);
  }

  refresh(): Promise<void> {
    return this.refreshRows(true);
  }

  refreshSearch(): Promise<void> {
    return this.refreshRows(false);
  }

  captureRows(isCurrent: () => boolean) {
    const data = this.getData();
    const page = this.getPage() ?? 1;
    const pageSize = this.getPageSize();
    const sort = JSON.stringify(this.getSort());
    const query = this.displayedQuery ?? this.rowQuery();
    const meta = {
      count: this.getMeta('count'),
      totalPage: this.getMeta('totalPage'),
      hasNext: this.getMeta('hasNext'),
      workspace: this.getMeta('workspace'),
    };
    return {
      page,
      isCurrent,
      restore: () => {
        if (!isCurrent()) return;
        this.setPage(page);
        // A search or a sort can change while the preview is open.
        if (query !== this.rowQuery() || sort !== JSON.stringify(this.getSort()) || pageSize !== this.getPageSize()) {
          this.clearRows();
          return;
        }
        this.refreshVersion++;
        this.displayedQuery = query;
        this.clearError();
        this.setSelectedRows([]);
        this.setData(data).setMeta(meta);
        this.loading = false;
      },
    };
  }

  clearRows(): void {
    this.refreshVersion++;
    this.setSelectedRows([]);
    this.displayedQuery = undefined;
    this.clearError();
    this.setData([]).setMeta({ count: 0, totalPage: 0, hasNext: false, workspace: undefined });
    this.loading = false;
  }

  private async refreshRows(showTableLoading: boolean): Promise<void> {
    const request = ++this.refreshVersion;
    // A newer filter, search, or page request owns the rows, even when an earlier response is still pending.
    // The automatic loading mode and initial filter setup both refresh the grouped workspace.
    // Use the native resource's event-loop boundary so only the final filters reach the server.
    if (this.displayedQuery === undefined && this.getRequestParameter('workspaceGroupByRun') && showTableLoading) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    } else {
      await Promise.resolve();
    }
    if (request !== this.refreshVersion) return;
    this.clearError();
    this.loading = showTableLoading;
    try {
      const query = this.rowQuery();
      const { data, meta } = await this.runAction<unknown[], { page?: number; pageSize?: number }>(
        this._refreshActionName,
        { method: 'get', ...this.getRefreshRequestOptions() },
      );
      if (request !== this.refreshVersion) return;
      if (this.displayedQuery !== query) this.setSelectedRows([]);
      this.displayedQuery = query;
      this.setData(data).setMeta(meta ?? {});
      if (meta?.page) this.setPage(meta.page);
      if (meta?.pageSize) this.setPageSize(meta.pageSize);
      this.emit('refresh');
    } catch (error) {
      if (request !== this.refreshVersion) return;
      if (showTableLoading) this.setError(error instanceof ResourceError ? error : new ResourceError(error));
      throw error;
    } finally {
      if (request === this.refreshVersion) this.loading = false;
    }
  }
}
