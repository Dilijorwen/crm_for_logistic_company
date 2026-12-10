/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createMockDatabase, type Database } from '@nocobase/database';
import { afterEach, expect, it } from 'vitest';
import AddPermitWorkspaceSections from '../20261209010000-add-permit-workspace-sections';

let db: Database;
afterEach(async () => db?.close());

it('backfills legacy documents by status and preserves manually assigned sections', async () => {
  db = await createMockDatabase();
  await db.clean({ drop: true });
  db.collection({
    name: 'permit_documents',
    fields: [{ name: 'status', type: 'string', allowNull: true }],
  });
  db.collection({
    name: 'fields',
    fields: [
      { name: 'collectionName', type: 'string' },
      { name: 'name', type: 'string' },
      { name: 'type', type: 'string' },
    ],
  });
  await db.sync();
  const documents = db.getRepository('permit_documents');
  for (const [index, status] of ['valid', 'suspended', 'terminated', null].entries()) {
    await documents.create({ values: { id: index + 1, status } });
  }
  const migration = new AddPermitWorkspaceSections({ db } as unknown as ConstructorParameters<
    typeof AddPermitWorkspaceSections
  >[0]);
  await migration.up();
  const [results] = await db.sequelize.query('select id, workspace_section from permit_documents order by id');
  expect(results.map((row) => (row as { workspace_section: string }).workspace_section)).toEqual([
    'active',
    'archived',
    'archived',
    'active',
  ]);

  await db.sequelize.query(
    "update permit_documents set workspace_section = 'active', workspace_manual = true where id = 2",
  );
  await migration.up();
  const [manuallyMoved] = await db.sequelize.query('select workspace_section from permit_documents where id = 2');
  expect(manuallyMoved).toEqual([{ workspace_section: 'active' }]);
  expect(await db.getRepository('fields').count()).toBe(2);
});
