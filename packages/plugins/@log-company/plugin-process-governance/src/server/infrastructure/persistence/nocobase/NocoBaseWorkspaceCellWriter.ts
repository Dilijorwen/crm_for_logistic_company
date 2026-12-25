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
      const findRow = () =>
        this.db.getRepository('logistics_work_items').findOne({
          filterByTk: rowId,
          filter: rowScope,
          fields: ['run_id', 'shipment_id'],
          transaction,
        });
      const row = await findRow();
      if (!row) return 'row-unavailable';
      const runId = row.get('run_id');
      const shipmentId = row.get('shipment_id');
      const sourceId = source.resource === 'transport_runs' ? runId : shipmentId;
      if (sourceId == null) return 'no-shipment';

      // Match workspace deletion's lock order. Removing a link does not lock either parent.
      for (const [resource, id] of [
        ['shipments', shipmentId],
        ['transport_runs', runId],
      ] as const) {
        if (id == null) continue;
        const locked = await this.db.getModel(resource).findOne({
          where: { id },
          attributes: ['id'],
          lock: resource === source.resource ? transaction.LOCK.UPDATE : transaction.LOCK.SHARE,
          transaction,
        });
        if (!locked) return resource === source.resource ? 'source-forbidden' : 'row-unavailable';
      }
      if (shipmentId != null) {
        const link = await this.db.getModel('transport_run_shipments').findOne({
          where: { transport_run_id: runId, shipment_id: shipmentId },
          attributes: ['shipment_id'],
          lock: transaction.LOCK.SHARE,
          transaction,
        });
        if (!link) return 'row-unavailable';
      }

      // The scoped view may have changed while waiting. Its association filters cannot take FOR UPDATE.
      if (!(await findRow())) return 'row-unavailable';
      const updated = await this.db.getRepository(source.resource).update({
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
