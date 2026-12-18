/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Model, Transaction } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import logisticsWorkItems from '../collections/logisticsWorkItems';
import {
  assignWorkspaceParents,
  workspaceColumn,
  type WorkspaceFlowTree,
} from '../infrastructure/metadata/LogisticsWorkspaceNativeModels';
import { LOGISTICS_WORKSPACE_VIEW_WITH_COMMENTS_SQL } from '../infrastructure/read-model/LogisticsWorkspaceViewSql';

const tableUid = 'lclogworkspacetable';
const standardTitles: Record<string, string[]> = {
  company_name: ['Наша компания', 'Импортер'],
  chinese_client_name: ['Клиент'],
  invoice_number: ['Инвойс'],
  declaration_number: ['Номер декларации', 'ДТ'],
  application_number: ['Номер заявления', 'ЗВ'],
  ntm_certificate_goods: ['Товары для сертификата', 'СС/ДС'],
  ntm_skk_goods: ['СКК'],
  customs_scheme: ['Схема'],
};

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<WorkspaceFlowTree | null>;
  upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }, options: Options): Promise<unknown>;
  attach(
    uid: string,
    target: {
      parentId: string;
      subKey: 'columns';
      subType: 'array';
      position: 'last' | { type: 'after'; target: string };
    },
    options: Options,
  ): Promise<unknown>;
}

function path(column: WorkspaceFlowTree) {
  return (column.stepParams?.fieldSettings as { init?: { fieldPath?: string } } | undefined)?.init?.fieldPath;
}

function standardTitle(field: string, current: unknown) {
  if (typeof current !== 'string' || !standardTitles[field]?.includes(current)) return;
  return logisticsWorkItems.fields?.find((item) => item.name === field)?.uiSchema?.title;
}

export async function updateWorkspaceCardColumns(models: Models, options: Options) {
  const table = await models.findModelById(tableUid, options);
  if (!table) return;
  const columns = table.subModels?.columns;
  const existing = Array.isArray(columns) ? columns : [];
  for (const column of existing) {
    const title = standardTitle(path(column) ?? '', column.props?.title);
    if (title) await models.upsertModel({ uid: column.uid, props: { ...column.props, title } }, options);
  }
  if (existing.some((column) => path(column) === 'declaration_number')) return;
  const anchor = existing.find((column) => path(column) === 'invoice_number');
  const column = workspaceColumn('lcwsdeclarationnumber', logisticsWorkItems.name, 'declaration_number');
  column.props = { title: 'Номер ДТ', width: 235 };
  assignWorkspaceParents(column);
  await models.upsertModel(column, options);
  await models.attach(
    column.uid,
    {
      parentId: tableUid,
      subKey: 'columns',
      subType: 'array',
      position: anchor ? { type: 'after', target: anchor.uid } : 'last',
    },
    options,
  );
}

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    await this.db.sequelize.transaction(async (transaction) => {
      if (this.db.sequelize.getDialect() === 'postgres') {
        await this.db.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
        await this.db.sequelize.query(LOGISTICS_WORKSPACE_VIEW_WITH_COMMENTS_SQL, { transaction });
      }
      if (this.db.getCollection('fields')) {
        const fields = this.db.getRepository('fields');
        const collectionName = logisticsWorkItems.name;
        const names = [...Object.keys(standardTitles), 'declarant_comment'];
        const current: Model[] = await fields.find({ filter: { collectionName, name: { $in: names } }, transaction });
        for (const field of current) {
          const schema = field.get('uiSchema') as { title?: string } | undefined;
          const title = standardTitle(String(field.get('name')), schema?.title);
          if (title) await field.update({ uiSchema: { ...schema, title } }, { transaction });
        }
        if (!current.some((field) => field.get('name') === 'declarant_comment')) {
          const definition = logisticsWorkItems.fields?.find((field) => field.name === 'declarant_comment');
          if (!definition) throw new Error('Не найдено поле комментария декларанта.');
          await fields.create({ values: { collectionName, ...definition }, transaction });
        }
      }
      if (this.db.getCollection('flowModels')) {
        const models = this.db.getRepository('flowModels') as unknown as Models;
        await updateWorkspaceCardColumns(models, { transaction, includeAsyncNode: true });
      }
    });
  }
}
