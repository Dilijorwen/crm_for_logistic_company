/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Database, Transaction } from '@nocobase/database';
import { castArray, cloneDeep, defaultsDeep, get, isEqual, pick, set } from 'lodash';
import { russianClientsTable, type ClientDirectoryModel } from './russianClientsTable';

type Parent = { parentId: string; subKey: string; subType: 'object' | 'array' };
type Position = { position: { type: 'before'; target: string } };
type Options = { transaction: Transaction };

interface Models {
  findModelById(uid: string, options: Options & { includeAsyncNode: true }): Promise<ClientDirectoryModel | null>;
  upsertModel(model: Partial<ClientDirectoryModel & Parent>, options: Options): Promise<unknown>;
  attach(uid: string, parent: Parent & Position, options: Options): Promise<unknown>;
}

const originalIds = new Set(
  [
    'name',
    'namevalue',
    'create',
    'createpage',
    'createtab',
    'creategrid',
    'form',
    'formgrid',
    'formname',
    'input',
    'save',
  ].map((suffix) => 'lccargoclients' + suffix),
);

function updatedSettings(saved: ClientDirectoryModel, defaults: ClientDirectoryModel) {
  const keys = ['props', 'stepParams'];
  const settings = defaultsDeep(cloneDeep(pick(saved, keys)), pick(defaults, keys));
  const previous: Record<string, unknown> = {};
  if (saved.uid === 'lccargoclientscreate') {
    previous['props.title'] = 'Добавить клиента';
    previous['stepParams.buttonSettings.general.title'] = 'Добавить клиента';
    previous['stepParams.popupSettings.openView.mode'] = 'dialog';
    previous['stepParams.popupSettings.openView.size'] = 'small';
  }
  if (saved.uid === 'lccargoclientsname') {
    previous['stepParams.tableColumnSettings.quickEdit.editable'] = true;
  }
  for (const [path, value] of Object.entries(previous)) {
    if (get(saved, path) === value) set(settings, path, get(defaults, path));
  }
  return isEqual(settings, pick(saved, keys)) ? undefined : settings;
}

function identifiesSameItem(item: ClientDirectoryModel, expected: ClientDirectoryModel, subKey: string) {
  if (subKey === 'actions') return item.use === expected.use;
  const path = get(expected.stepParams, 'fieldSettings.init.fieldPath');
  return path !== undefined && path === get(item.stepParams, 'fieldSettings.init.fieldPath');
}

export async function upgradeRussianClientsTable(db: Database, transaction: Transaction) {
  const models = db.getRepository('flowModels') as unknown as Models;
  const options = { transaction, includeAsyncNode: true as const };
  const savedTable = await models.findModelById(russianClientsTable.uid, options);
  if (!savedTable) return;

  async function supplement(saved: ClientDirectoryModel, defaults: ClientDirectoryModel) {
    if (saved.use !== defaults.use) return;
    const settings = updatedSettings(saved, defaults);
    if (settings) await models.upsertModel({ uid: saved.uid, ...settings }, options);

    for (const [subKey, children] of Object.entries(defaults.subModels || {})) {
      const current = saved.subModels?.[subKey];
      const siblings = current ? castArray(current) : [];
      for (const child of castArray(children)) {
        const same = siblings.find((item) => item.uid === child.uid);
        if (same) {
          await supplement(same, child);
          continue;
        }
        // Keep removed stock fields, replacement popups and actions added in the designer as configured.
        if (
          originalIds.has(child.uid) ||
          (current && !Array.isArray(current)) ||
          siblings.some((item) => identifiesSameItem(item, child, subKey))
        )
          continue;
        if (await models.findModelById(child.uid, options)) continue;
        const parent: Parent = { parentId: saved.uid, subKey, subType: Array.isArray(children) ? 'array' : 'object' };
        await models.upsertModel({ ...child, ...parent }, options);
        const create =
          child.use === 'CollectionSearchActionModel' && siblings.find((item) => item.use === 'AddNewActionModel');
        if (create)
          await models.attach(child.uid, { ...parent, position: { type: 'before', target: create.uid } }, options);
      }
    }
  }

  await supplement(savedTable, russianClientsTable);
}
