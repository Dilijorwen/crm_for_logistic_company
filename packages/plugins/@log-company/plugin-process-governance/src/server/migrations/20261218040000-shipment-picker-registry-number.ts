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
import type { WorkspaceFlowTree } from '../infrastructure/metadata/LogisticsWorkspaceNativeModels';
import { registryNumberTitle } from '../infrastructure/metadata/WorkspaceAssociatedShipmentsTree';

const columns = [
  'lcwscreaterununifiedshipmentfieldpickertablecol0',
  'lcwsrunformunifiedshipmentfieldpickertablecol0',
  'lcwsrsassocol0',
];

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<WorkspaceFlowTree | null>;
  upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }, options: Options): Promise<unknown>;
}

export function pickerColumnPatch({ uid, use, props, stepParams }: WorkspaceFlowTree) {
  const field = stepParams?.fieldSettings as { init?: { collectionName?: string; fieldPath?: string } } | undefined;
  if (
    use !== 'TableColumnModel' ||
    field?.init?.collectionName !== 'shipments' ||
    field.init.fieldPath !== 'shipment_number'
  ) {
    return;
  }
  const settings = stepParams?.tableColumnSettings as { title?: { title?: string } } | undefined;
  const previous = settings?.title?.title || props?.title;
  if (previous && previous !== 'Карточка ДТ' && previous !== 'Номер поставки') return;
  return {
    uid,
    props: { ...props, title: registryNumberTitle },
    stepParams: {
      ...stepParams,
      tableColumnSettings: { ...settings, title: { ...settings?.title, title: registryNumberTitle } },
    },
  };
}

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    if (!this.db.getCollection('flowModels')) return;
    const models = this.db.getRepository('flowModels') as unknown as Models;
    await this.db.sequelize.transaction(async (transaction) => {
      const options: Options = { transaction, includeAsyncNode: true };
      for (const uid of columns) {
        const column = await models.findModelById(uid, options);
        const patch = column && pickerColumnPatch(column);
        if (patch) await models.upsertModel(patch, options);
      }
    });
  }
}
