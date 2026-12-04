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
import RestorePermitCategoryTableDisplay from '../20261204010000-restore-permit-category-table-display';
import RestorePermitWorkspaceFieldModels from '../20261204020000-restore-permit-workspace-field-models';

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

  const categoryColumn = await repository.findModelById('permits-workspace-category');
  await repository.upsertModel({
    uid: 'custom-category',
    use: 'TableColumnModel',
    parentId: 'outside',
    subKey: 'columns',
    subType: 'array',
    stepParams: { fieldSettings: { init: { collectionName: 'permit_documents', fieldPath: 'category' } } },
    subModels: { field: { uid: 'custom-category-display', use: 'DisplayTextFieldModel' } },
  });
  await repository.upsertModel({
    uid: 'unrelated-category',
    use: 'TableColumnModel',
    parentId: 'regulations',
    subKey: 'columns',
    subType: 'array',
    stepParams: { fieldSettings: { init: { collectionName: 'technical_regulations', fieldPath: 'category' } } },
  });
  const customCategory = await repository.findModelById('custom-category');
  const unrelatedCategory = await repository.findModelById('unrelated-category');
  const restore = new RestorePermitCategoryTableDisplay({ db } as unknown as ConstructorParameters<
    typeof RestorePermitCategoryTableDisplay
  >[0]);

  await restore.up();
  const restoredCategory = await repository.findModelById(categoryColumn.uid);
  expect(restoredCategory).toMatchObject({
    ...categoryColumn,
    subModels: { field: { use: 'DisplayEnumFieldModel' } },
  });
  await restore.up();
  expect(await repository.findModelById(categoryColumn.uid)).toEqual(restoredCategory);
  expect(await repository.findModelById('custom-category')).toEqual(customCategory);
  expect(await repository.findModelById('unrelated-category')).toEqual(unrelatedCategory);

  const workspaceFields = [
    ['permits-workspace-category', 'DisplayEnumFieldModel'],
    ['permits-workspace-period_from', 'DisplayDateTimeFieldModel'],
    ['permits-workspace-period_until', 'DisplayDateTimeFieldModel'],
    ['regulations-workspace-fsa_id', 'DisplayNumberFieldModel'],
  ];
  const repair = new RestorePermitWorkspaceFieldModels({ db } as unknown as ConstructorParameters<
    typeof RestorePermitWorkspaceFieldModels
  >[0]);
  const previous = await Promise.all(workspaceFields.map(([uid]) => repository.findModelById(uid)));
  const tablesBefore = await Promise.all(['permits', 'regulations'].map((uid) => repository.findModelById(uid)));
  await repair.up();
  for (const [index, [uid, use]] of workspaceFields.entries()) {
    const column = await repository.findModelById(uid);
    expect(column, uid).toMatchObject({ ...previous[index], subModels: { field: { use } } });
  }
  expect(await repository.findModelById(categoryColumn.uid)).toEqual(restoredCategory);
  expect(await repository.findModelById('custom-category')).toEqual(customCategory);
  expect(await repository.findModelById('unrelated-category')).toEqual(unrelatedCategory);
  for (const tableBefore of tablesBefore) {
    const tableAfter = await repository.findModelById(tableBefore.uid);
    expect(tableAfter.subModels.columns.map(({ uid }: { uid: string }) => uid)).toEqual(
      tableBefore.subModels.columns.map(({ uid }: { uid: string }) => uid),
    );
    expect(tableAfter.subModels.actions).toEqual(tableBefore.subModels.actions);
  }
  const repaired = await Promise.all(workspaceFields.map(([uid]) => repository.findModelById(uid)));
  await repair.up();
  expect(await Promise.all(workspaceFields.map(([uid]) => repository.findModelById(uid)))).toEqual(repaired);

  await migration.down();
  expect((await repository.findModelById('permits-grid')).use).toBe('BlockGridModel');
});
