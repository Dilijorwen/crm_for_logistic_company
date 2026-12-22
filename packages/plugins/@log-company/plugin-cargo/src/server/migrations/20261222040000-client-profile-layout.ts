/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Transaction } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import { get, isMatch, merge } from 'lodash';
import {
  clientProfiles,
  processPreview,
  profileDisplay,
  profileDisplaySettings,
  profileGrid,
} from '../infrastructure/metadata/clientProfile';
import type { ClientDirectoryModel } from '../infrastructure/metadata/russianClientsTable';

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<ClientDirectoryModel | null>;
  upsertModel(
    model: Partial<ClientDirectoryModel> & { uid: string; parentId?: string; subKey?: string; subType?: string },
    options: Options,
  ): Promise<unknown>;
}

export default class extends Migration {
  on = 'afterSync';

  async up() {
    const models = this.db.getRepository('flowModels') as unknown as Models;
    await this.db.sequelize.transaction(async (transaction) => {
      const options = { transaction, includeAsyncNode: true as const };
      for (const profile of clientProfiles) {
        const { collectionName, details, editForm, namePopup, editPopup } = profile;
        const resource = { dataSourceKey: 'main', collectionName };
        for (const editing of [false, true]) {
          const block = await models.findModelById(editing ? editForm : details, options);
          if (
            !block ||
            !isMatch(block, {
              use: editing ? 'EditFormModel' : 'DetailsBlockModel',
              stepParams: { resourceSettings: { init: resource } },
            })
          )
            continue;
          const grid = block.subModels?.grid;
          if (
            !grid ||
            Array.isArray(grid) ||
            grid.uid !== (editing ? profile.editGrid : profile.grid) ||
            grid.use !== (editing ? 'FormGridModel' : 'DetailsGridModel')
          )
            continue;
          const items = grid.subModels?.items;
          if (!Array.isArray(items)) continue;
          const preview = processPreview(profile);
          if (editing) {
            const existing = items.find((item) => item.uid === preview.uid);
            if (existing && !isMatch(existing, preview)) continue;
            if (!existing) {
              if (await models.findModelById(preview.uid, options)) continue;
              await models.upsertModel({ ...preview, parentId: grid.uid, subKey: 'items', subType: 'array' }, options);
            }
          } else {
            if (
              !items.some(
                (item) =>
                  item.uid === profile.detail &&
                  isMatch(item.subModels ?? {}, { field: { use: 'ClientProcessLinksFieldModel' } }),
              )
            )
              continue;
            for (const item of items) {
              const field = item.subModels?.field;
              const path: unknown = get(item, 'stepParams.fieldSettings.init.fieldPath');
              if (
                !field ||
                Array.isArray(field) ||
                typeof path !== 'string' ||
                !['name', 'contact_info', 'comment', 'is_active'].includes(path) ||
                field.use !== (path === 'is_active' ? 'DisplayCheckboxFieldModel' : 'DisplayTextFieldModel')
              )
                continue;
              await models.upsertModel({ uid: field.uid, use: profileDisplay }, options);
              await models.upsertModel(
                {
                  uid: item.uid,
                  stepParams: merge({}, item.stepParams, { detailItemSettings: profileDisplaySettings }),
                },
                options,
              );
            }
          }
          const layout = profileGrid(items, editing ? preview.uid : profile.detail);
          await models.upsertModel({ uid: grid.uid, stepParams: { ...grid.stepParams, ...layout } }, options);
          const popup = await models.findModelById(editing ? editPopup : namePopup, options);
          const open = get(popup, 'stepParams.popupSettings.openView');
          if (
            popup &&
            isMatch(open ?? {}, { ...resource, mode: 'dialog', size: editing ? 'small' : 'medium', uid: popup.uid })
          ) {
            await models.upsertModel(
              {
                uid: popup.uid,
                stepParams: merge({}, popup.stepParams, { popupSettings: { openView: { size: 'large' } } }),
              },
              options,
            );
          }
        }
      }
    });
  }
}
