/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Application } from '@nocobase/server';
import type { Transaction } from '@nocobase/database';
import { Op } from 'sequelize';
import { russianClientsTable } from './russianClientsTable';
import { cargoRegistry } from './cargoOrdersTable';
import { fillCargoPageModelParents } from './cargoPageModelParents';

const pages = [
  {
    uid: 'lccargoorders',
    title: 'Карго',
    afterTitle: 'Процессы',
    block: cargoRegistry,
  },
  { uid: 'lcrussianclients', title: 'Русские', afterTitle: 'Китайцы', block: russianClientsTable },
];

export async function installCargoWorkspace(app: Application) {
  const { db } = app;
  const routes = db.getRepository('desktopRoutes');
  const schemas = db.getRepository('uiSchemas') as unknown as {
    insert(schema: Record<string, unknown>, options: { transaction: Transaction }): Promise<unknown>;
  };
  const flow = db.getRepository('flowModels') as unknown as {
    upsertModel(model: Record<string, unknown>, options: { transaction: Transaction }): Promise<unknown>;
  };
  await db.sequelize.transaction(async (transaction) => {
    const workspace = await routes.findOne({ filter: { schemaUid: 'lclogworkspace' }, transaction });
    const parentId = workspace?.get('parentId') ?? null;
    for (const { uid, title, afterTitle, block } of pages) {
      // Existing pages, including their designer customizations and role grants, belong to the administrator.
      if (await routes.findOne({ filter: { schemaUid: uid }, transaction })) continue;
      const anchor =
        uid === 'lccargoorders'
          ? workspace
          : await routes.findOne({ filter: { parentId, title: afterTitle }, transaction });
      const position = anchor ? Number(anchor.get('sort')) + 1 : undefined;
      if (position !== undefined) {
        await routes.model.increment('sort', { by: 1, where: { parentId, sort: { [Op.gte]: position } }, transaction });
      }
      const page = await routes.create({
        values: { parentId, title, type: 'flowPage', schemaUid: uid, sort: position },
        transaction,
      });
      const tabUid = uid + 'tab';
      await routes.create({
        values: {
          parentId: page.get('id'),
          title,
          type: 'tabs',
          schemaUid: tabUid,
          tabSchemaName: tabUid,
          hidden: true,
          sort: 1,
        },
        transaction,
      });
      await schemas.insert({ type: 'void', 'x-component': 'FlowRoute', 'x-uid': uid }, { transaction });
      await flow.upsertModel(
        {
          uid,
          use: 'RouteModel',
          subModels: {
            page: {
              uid: uid + 'page',
              use: 'RootPageModel',
              ...(uid === 'lccargoorders' && { stepParams: { pageSettings: { general: { displayTitle: false } } } }),
            },
          },
        },
        { transaction },
      );
      await flow.upsertModel(
        {
          uid: tabUid,
          use: 'RouteModel',
          subModels: { grid: { uid: uid + 'grid', use: 'BlockGridModel', async: true, subModels: { items: [block] } } },
        },
        { transaction },
      );
    }
    await fillCargoPageModelParents(db, transaction);
  });
}
