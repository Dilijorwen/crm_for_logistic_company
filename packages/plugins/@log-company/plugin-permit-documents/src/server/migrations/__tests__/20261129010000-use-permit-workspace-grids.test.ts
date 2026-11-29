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
import flowModels from '../../../../../../@nocobase/plugin-flow-engine/src/server/collections/flowModels';
import flowModelTreePath from '../../../../../../@nocobase/plugin-flow-engine/src/server/collections/flowModelTreePath';
import { FlowModelRepository } from '../../../../../../@nocobase/plugin-flow-engine/src/server/repository';
import UsePermitWorkspaceGrids from '../20261129010000-use-permit-workspace-grids';

let db: Database;
afterEach(async () => db?.close());

it('upgrades only the permit workspace pages and preserves their native actions, links and column identities', async () => {
  db = await createMockDatabase();
  await db.clean({ drop: true });
  db.registerRepositories({ FlowModelRepository });
  db.collection(flowModels);
  db.collection(flowModelTreePath);
  db.collection({
    name: 'desktopRoutes',
    fields: [
      { name: 'type', type: 'string' },
      { name: 'title', type: 'string' },
      { name: 'parentId', type: 'integer' },
      { name: 'schemaUid', type: 'string' },
    ],
  });
  await db.sync();
  const routes = db.getRepository('desktopRoutes');
  const group = await routes.create({ values: { type: 'group', title: 'Разрешительные документы' } });
  const repository = db.getRepository<FlowModelRepository>('flowModels');
  const tableCases = [
    {
      uid: 'permits',
      collectionName: 'permit_documents',
      existing: 'name',
      expected: ['name', 'category', 'period_from', 'period_until'],
    },
    {
      uid: 'regulations',
      collectionName: 'technical_regulations',
      existing: 'doc_num',
      expected: ['doc_num', 'fsa_id'],
    },
    { uid: 'outside', collectionName: 'permit_documents', existing: 'title', expected: ['title'] },
  ];
  const popup = { popupSettings: { openView: { mode: 'dialog', uid: 'original-view' } } };
  for (const entry of tableCases) {
    const page = await routes.create({
      values: {
        type: 'flowPage',
        schemaUid: entry.uid + '-page',
        parentId: entry.uid === 'outside' ? null : group.get('id'),
      },
    });
    await routes.create({ values: { type: 'tabs', schemaUid: entry.uid + '-tab', parentId: page.get('id') } });
    await repository.upsertModel({
      uid: entry.uid + '-tab',
      subModels: {
        grid: {
          uid: entry.uid + '-grid',
          use: 'BlockGridModel',
          subModels: {
            items: [
              {
                uid: entry.uid,
                use: 'TableBlockModel',
                stepParams: { resourceSettings: { init: { collectionName: entry.collectionName } } },
                subModels: {
                  columns: [
                    {
                      uid: entry.uid + '-label',
                      use: 'TableColumnModel',
                      stepParams: { fieldSettings: { init: { fieldPath: entry.existing } }, ...popup },
                    },
                  ],
                  actions: [{ uid: entry.uid + '-new', use: 'AddNewActionModel', stepParams: popup }],
                },
              },
            ],
          },
        },
      },
    });
  }

  const migration = new UsePermitWorkspaceGrids({ db } as unknown as ConstructorParameters<
    typeof UsePermitWorkspaceGrids
  >[0]);
  await migration.up();
  await migration.up();

  for (const entry of tableCases) {
    const grid = await repository.findModelById(entry.uid + '-grid');
    expect(grid.use).toBe(entry.uid === 'outside' ? 'BlockGridModel' : 'PermitDocumentsPageGridModel');
    const table = await repository.findModelById(entry.uid);
    expect(table.use).toBe('TableBlockModel');
    expect(table.subModels.actions).toMatchObject([{ uid: entry.uid + '-new', stepParams: popup }]);
    const columns = table.subModels.columns;
    expect(columns[0]).toMatchObject({ uid: entry.uid + '-label', stepParams: popup });
    expect(
      columns.map(
        (column: { stepParams: { fieldSettings: { init: { fieldPath: string } } } }) =>
          column.stepParams.fieldSettings.init.fieldPath,
      ),
    ).toEqual(entry.expected);
  }

  await migration.down();
  expect((await repository.findModelById('permits-grid')).use).toBe('BlockGridModel');
});
