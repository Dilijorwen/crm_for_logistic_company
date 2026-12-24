/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to https://www.nocobase.com/agreement.
 */

import { describe, expect, it, vi } from 'vitest';
import { installCargoWorkspace } from '../installCargoWorkspace';

vi.mock('../cargoPageModelParents', () => ({ fillCargoPageModelParents: vi.fn() }));

type Route = { schemaUid: string; id: number; parentId: number | null; title?: string; sort?: number };

function matches<T extends object>(record: T, filter: Partial<T>) {
  for (const key in filter) {
    if (Object.prototype.hasOwnProperty.call(filter, key) && record[key] !== filter[key]) return false;
  }
  return true;
}

function setup(initialRoutes: Route[] = []) {
  const savedRoutes = [...initialRoutes];
  const getModel = (route: Route) => ({ get: (name: keyof Route) => route[name] });
  const routes = {
    findOne: vi.fn(async ({ filter }: { filter: Partial<Route> }) => {
      const match = savedRoutes.find((route) => matches(route, filter));
      return match ? getModel(match) : null;
    }),
    create: vi.fn(async ({ values }: { values: Omit<Route, 'id'> }) => {
      const route = { ...values, id: savedRoutes.length + 100 };
      savedRoutes.push(route);
      return getModel(route);
    }),
    model: { increment: vi.fn() },
  };
  const repositories = { desktopRoutes: routes, uiSchemas: { insert: vi.fn() }, flowModels: { upsertModel: vi.fn() } };
  const app = {
    db: {
      getRepository: (name: keyof typeof repositories) => repositories[name],
      sequelize: { transaction: (run: (transaction: object) => Promise<void>) => run({}) },
    },
  } as unknown as Parameters<typeof installCargoWorkspace>[0];

  return { app, savedRoutes, routes, models: repositories.flowModels };
}

describe('installCargoWorkspace', () => {
  it('creates both menu pages at the root without a logistics workspace and preserves them on re-enable', async () => {
    const { app, savedRoutes, routes, models } = setup();

    await installCargoWorkspace(app);
    await installCargoWorkspace(app);

    expect(savedRoutes.filter(({ parentId }) => parentId === null).map(({ schemaUid }) => schemaUid)).toEqual([
      'lccargoorders',
      'lcrussianclients',
    ]);
    expect(routes.create).toHaveBeenCalledTimes(4);
    expect(models.upsertModel).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'lccargoorders',
        subModels: {
          page: {
            uid: 'lccargoorderspage',
            use: 'RootPageModel',
            stepParams: { pageSettings: { general: { displayTitle: false } } },
          },
        },
      }),
      expect.anything(),
    );
  });

  it.each([null, 5])('places pages after their anchors at menu level %s', async (parentId) => {
    const { app, savedRoutes } = setup([
      { schemaUid: 'lclogworkspace', id: 1, parentId, sort: 2 },
      { schemaUid: 'clients', id: 2, parentId, title: 'Китайцы', sort: 4 },
    ]);

    await installCargoWorkspace(app);

    expect(savedRoutes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ schemaUid: 'lccargoorders', parentId, sort: 3 }),
        expect.objectContaining({ schemaUid: 'lcrussianclients', parentId, sort: 5 }),
      ]),
    );
  });
});
