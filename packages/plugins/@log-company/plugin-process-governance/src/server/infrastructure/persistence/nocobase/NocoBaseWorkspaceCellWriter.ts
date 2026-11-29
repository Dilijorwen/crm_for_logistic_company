/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Context } from '@nocobase/actions';
import type { Database, Filter } from '@nocobase/database';
import type { WorkspaceFieldSource } from '../../read-model/LogisticsWorkspaceFields';

interface WorkspaceCellWrite {
  rowId: string;
  source: Pick<WorkspaceFieldSource, 'resource' | 'sourceField'>;
  value: string | number | boolean | null;
  rowScope: Filter;
  sourceScope?: Filter;
}

export class NocoBaseWorkspaceCellWriter {
  constructor(private readonly db: Database) {}

  async update(
    { rowId, source, value, rowScope, sourceScope }: WorkspaceCellWrite,
    context: Context,
  ): Promise<'updated' | 'row-unavailable' | 'no-shipment' | 'source-forbidden'> {
    return this.db.sequelize.transaction(async (transaction) => {
      const row = await this.db.getRepository('logistics_work_items').findOne({
        filterByTk: rowId,
        filter: rowScope,
        fields: ['run_id', 'shipment_id'],
        transaction,
      });
      if (!row) return 'row-unavailable';
      const sourceId = row.get(source.resource === 'transport_runs' ? 'run_id' : 'shipment_id');
      if (sourceId == null) return 'no-shipment';

      const repository = this.db.getRepository(source.resource);
      // Association scopes can add GROUP BY, which PostgreSQL cannot lock with FOR UPDATE.
      const locked = await repository.findOne({
        filterByTk: String(sourceId),
        fields: ['id'],
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!locked) return 'source-forbidden';

      const updated = await repository.update({
        filterByTk: String(sourceId),
        filter: sourceScope,
        values: { [source.sourceField]: value },
        transaction,
        context,
      });
      return Array.isArray(updated) && updated.length === 1 ? 'updated' : 'source-forbidden';
    });
  }
}
