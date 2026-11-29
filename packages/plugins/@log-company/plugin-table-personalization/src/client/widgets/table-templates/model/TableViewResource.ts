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

  refresh(): Promise<void> {
    return this.refreshRows(true);
  }

  refreshSearch(): Promise<void> {
    return this.refreshRows(false);
  }

  clearRows(): void {
    this.refreshVersion++;
    this.clearError();
    this.setData([]).setMeta({ count: 0, hasNext: false });
    this.loading = false;
  }

  private async refreshRows(showTableLoading: boolean): Promise<void> {
    const request = ++this.refreshVersion;
    // A newer filter, search, or page request owns the rows, even when an earlier response is still pending.
    await Promise.resolve();
    if (request !== this.refreshVersion) return;
    this.clearError();
    this.loading = showTableLoading;
    try {
      const { data, meta } = await this.runAction<unknown[], { page?: number; pageSize?: number }>(
        this._refreshActionName,
        { method: 'get', ...this.getRefreshRequestOptions() },
      );
      if (request !== this.refreshVersion) return;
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
