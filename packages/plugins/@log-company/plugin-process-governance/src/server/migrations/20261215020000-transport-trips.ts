/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { Migration } from '@nocobase/server';
import type { Transaction } from '@nocobase/database';
import { synchronizeTripNumbers } from '../infrastructure/persistence/nocobase/TransportTripNumbers';
import type { WorkspaceFlowTree } from '../infrastructure/metadata/LogisticsWorkspaceNativeModels';
import logisticsWorkItems from '../collections/logisticsWorkItems';

const titles = new Map<string, string>([
  ['Машины', 'Транспортные средства'],
  ['Машина', 'Транспортное средство'],
  ['Номер машины в CRM', 'Номер ТС в CRM'],
  ['Номер машины', 'Номер ТС'],
  ['Исходная машина для реэкспорта', 'Исходное ТС для реэкспорта'],
  ['Машины реэкспорта', 'ТС реэкспорта'],
  ['Поставки машины', 'Поставки ТС'],
  ['Сохранить машину', 'Сохранить ТС'],
  ['Документы машины', 'Документы ТС'],
  ['Редактирование машины', 'Редактирование ТС'],
  ['Новая машина', 'Новое транспортное средство'],
  ['Создать машину', 'Создать ТС'],
  ['Удалить машины и поставки', 'Удалить ТС и поставки'],
  ['Машина, госномер, поставка, клиент, ДТ', 'ТС, госномер, поставка, клиент, ДТ'],
]);
const uids = [
  'lcwsrecordpage',
  'lcwsruntab',
  'lcwsnewruntab',
  'lcwsrunshipments',
  'lcwsdeleteshipment',
  'lclogworknewrun',
  'lclogworksearch',
  'lclogworkrun',
  ...['lcwscreaterun', 'lcwsrunform', 'lcwssidelinks'].flatMap((prefix) =>
    ['save', 'griddocumentsfiles', 'f6input'].map((suffix) => prefix + suffix),
  ),
];

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<WorkspaceFlowTree | null>;
  upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }, options: Options): Promise<unknown>;
}

export function vehicleLabelPatch({ uid, props, decoratorProps, stepParams }: WorkspaceFlowTree) {
  const source = { uid, props, decoratorProps, stepParams };
  const updated = JSON.stringify(source, (key, value: unknown) =>
    typeof value === 'string' && ['title', 'label', 'aria-label', 'searchPlaceholder'].includes(key)
      ? titles.get(value) ?? value
      : value,
  );
  if (updated !== JSON.stringify(source)) return JSON.parse(updated) as Partial<WorkspaceFlowTree> & { uid: string };
}

export default class extends Migration {
  on = 'afterLoad';
  async up() {
    const db = this.db;
    await db.sequelize.transaction(async (transaction) => {
      if (db.sequelize.getDialect() === 'postgres') {
        await db.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
        await db.sequelize.query(
          `
       CREATE SEQUENCE IF NOT EXISTS logistics_trip_number_seq AS integer;
       CREATE TABLE IF NOT EXISTS logistics_trip_memberships (
         transport_run_id bigint PRIMARY KEY REFERENCES transport_runs(id) ON DELETE CASCADE,
         trip_number integer NOT NULL CHECK (trip_number > 0)
       );
       LOCK TABLE transport_run_shipments IN SHARE MODE
     `,
          { transaction },
        );
        await synchronizeTripNumbers(db, transaction);
      }
      if (db.getCollection('collections')) {
        for (const [name, title, updated] of [
          ['transport_runs', 'Машины', 'Транспортные средства'],
          ['transport_run_history', 'История машин', 'История ТС'],
          ['transport_run_comments', 'Сообщения к машинам', 'Сообщения к ТС'],
        ]) {
          await db
            .getRepository('collections')
            .update({ filter: { name, title }, values: { title: updated }, transaction });
        }
      }
      if (db.getCollection('fields')) {
        const fields = db.getRepository('fields');
        const targets = await fields.find({
          filter: {
            collectionName: {
              $in: ['vehicles', 'shipments', 'transport_runs', 'transport_run_history', 'logistics_work_items'],
            },
            name: {
              $in: [
                'run_number',
                'registration_number',
                'registration_number_input',
                'parent_runs',
                'child_runs',
                'run',
                'runs',
              ],
            },
          },
          transaction,
        });
        for (const field of targets) {
          const schema = field.get('uiSchema') as { title?: string } | undefined;
          const title = schema?.title && titles.get(schema.title);
          if (title) await field.update({ uiSchema: { ...schema, title } }, { transaction });
        }
        const filter = { collectionName: logisticsWorkItems.name, name: 'run_created_at' };
        const date = logisticsWorkItems.fields?.find((item) => item.name === filter.name);
        if (date && !(await fields.findOne({ filter, transaction })))
          await fields.create({ values: { ...filter, ...date }, transaction });
      }
      if (!db.getCollection('flowModels')) return;
      const models = db.getRepository('flowModels') as unknown as Models;
      const options: Options = { transaction, includeAsyncNode: true };
      for (const uid of uids) {
        const node = await models.findModelById(uid, options);
        const patch = node && vehicleLabelPatch(node);
        if (patch) await models.upsertModel(patch, options);
      }
    });
  }
}
