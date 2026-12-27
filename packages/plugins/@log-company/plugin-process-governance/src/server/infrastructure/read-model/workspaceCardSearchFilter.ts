/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Filter, Model } from '@nocobase/database';
import { QueryTypes } from 'sequelize';
import { LOGISTICS_COLLECTIONS } from '../../../shared/logistics';
import { permitsWorkspaceField, type WorkspacePermission } from '../persistence/nocobase/workspacePermissions';
import { LOGISTICS_WORKSPACE_FIELD_SOURCES } from './LogisticsWorkspaceFields';

const textFields = [
  'invoice_number',
  'declaration_number',
  'application_number',
  'chinese_client_name',
  'registration_number',
];

interface WorkspaceAccess {
  workspace: WorkspacePermission;
  runs: WorkspacePermission;
  scope: Filter[];
}

export async function workspaceCardSearchFilter(
  db: Database,
  term: string,
  shipments: WorkspacePermission,
  access?: WorkspaceAccess,
): Promise<Filter> {
  const match = { $includes: term };
  const detached: Filter[] = [];
  const linked: Filter[] = [];
  const number = /^\d+$/.test(term) ? Number(term) : NaN;
  const validNumber = Number.isSafeInteger(number) && number > 0 && number <= 2147483647;
  for (const { name, resource, sourceField } of LOGISTICS_WORKSPACE_FIELD_SOURCES) {
    const source = resource === LOGISTICS_COLLECTIONS.runs ? access?.runs : shipments;
    if (!source || !permitsWorkspaceField(source, sourceField, 'read')) continue;
    if (resource === LOGISTICS_COLLECTIONS.shipments && textFields.includes(name)) {
      detached.push({ [name === 'chinese_client_name' ? 'chinese_client.name' : sourceField]: match });
    }
    if (!access || !permitsWorkspaceField(access.workspace, name, 'read')) continue;
    if (textFields.includes(name)) linked.push({ [name]: match });
    if (!validNumber) continue;
    if (name === 'shipment_number') linked.push({ process_card_number: number });
    if (name === 'run_number' && db.sequelize.getDialect() === 'postgres') {
      const runs = await db.sequelize.query<{ id: string }>(
        'SELECT transport_run_id::text AS id FROM logistics_trip_memberships WHERE trip_number = :number',
        { type: QueryTypes.SELECT, replacements: { number } },
      );
      if (runs.length) linked.push({ run_id: { $in: runs.map(({ id }) => id) } });
    }
  }

  const choices: Filter[] = [];
  if (access && linked.length) {
    // Match displayed values before paginating distinct shipments, including cards shared by multiple vehicles.
    const rows: Model[] = await db.getRepository(LOGISTICS_COLLECTIONS.workItems).find({
      fields: ['shipment_id'],
      filter: { $and: [...access.scope, { $or: linked }] },
    });
    const ids = [...new Set(rows.map((row) => row.get('shipment_id')).filter((id) => id != null))];
    if (ids.length) choices.push({ id: { $in: ids } });
  }
  if (detached.length) choices.push({ $and: [{ 'runs.id': { $notExists: true } }, { $or: detached }] });
  return choices.length ? { $or: choices } : { id: { $in: [] } };
}
