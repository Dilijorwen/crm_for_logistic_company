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

const labels = new Map([
  ['Добавить процесс', 'Создать процесс'],
  ['Поставка', 'Карточка ДТ'],
  ['Поставки', 'Карточки ДТ'],
  ['Поставки ТС', 'Карточки ДТ транспортного средства'],
  ['Номер поставки', 'Карточка ДТ'],
  ['Дата создания поставки', 'Дата создания карточки ДТ'],
  ['Добавить поставку', 'Добавить карточку ДТ'],
  ['Сохранить поставку', 'Сохранить карточку ДТ'],
  ['Данные поставки', 'Данные карточки ДТ'],
  ['Удалить ТС и поставки', 'Удалить ТС и карточки ДТ'],
  ['ТС, госномер, поставка, клиент, ДТ', 'ТС, госномер, карточка ДТ, клиент'],
  ['Новое транспортное средство', 'Создать процесс'],
  ['Создать ТС', 'Создать'],
  ['Сохранить ТС', 'Сохранить изменения'],
  ['Редактирование ТС', 'Редактирование процесса'],
]);
const uids = [
  'lcwsadd',
  'lcwsrecordpage',
  'lcwsruntab',
  'lcwsnewshiptab',
  'lcwsshiptab',
  'lcwsshipmentfulltab',
  'lcwsrsassocol0',
  'lcwsrscol0',
  'lcwsrsnew',
  'lcwsrunshipments',
  'lcwsdeleteshipment',
  'lclogworksearch',
  'lclogworklinks',
  'lclogworkshipment',
  'lclogworknewrun',
  'lcwscreaterunsave',
  'lcwsrunformsave',
  'lcwsshipformsave',
  'lcwscustomsformsave',
  'lcwsntmformsave',
  'lcwspageformsave',
  'lcwscreaterununifiedshipmentfieldpickertablecol0',
  'lcwsrunformunifiedshipmentfieldpickertablecol0',
  'lclogworkcol6',
  'lcwsrunformunifiedshipment',
  'lcwscreaterununifiedshipment',
];

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<WorkspaceFlowTree | null>;
  upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }, options: Options): Promise<unknown>;
}

export function processLabels({ uid, props, decoratorProps, stepParams }: WorkspaceFlowTree) {
  const node = { uid, props, decoratorProps, stepParams };
  const updated = JSON.stringify(node, (key, value: unknown) =>
    typeof value === 'string' && ['title', 'label', 'aria-label', 'searchPlaceholder'].includes(key)
      ? labels.get(value) ?? value
      : value,
  );
  if (updated !== JSON.stringify(node)) return JSON.parse(updated) as Partial<WorkspaceFlowTree> & { uid: string };
}

export default class extends Migration {
  on = 'afterLoad';
  async up() {
    const db = this.db;
    await db.sequelize.transaction(async (transaction) => {
      if (db.sequelize.getDialect() === 'postgres') {
        await db.sequelize.query(
          `
          SET LOCAL lock_timeout='5s';
          CREATE TABLE IF NOT EXISTS logistics_process_links (
            run_id bigint PRIMARY KEY REFERENCES transport_runs(id) ON DELETE CASCADE,
            anchor_id bigint NOT NULL REFERENCES transport_runs(id) ON DELETE CASCADE,
            CHECK(run_id<>anchor_id)
          );
          CREATE INDEX IF NOT EXISTS logistics_process_links_anchor ON logistics_process_links(anchor_id);
          LOCK TABLE transport_run_shipments,transport_run_parent_links IN SHARE MODE
        `,
          { transaction },
        );
        await synchronizeTripNumbers(db, transaction);
      }
      if (db.getCollection('collections')) {
        for (const [name, title, updated] of [
          ['shipments', 'Поставки', 'Карточки ДТ'],
          ['shipment_history', 'История поставок', 'История карточек ДТ'],
        ]) {
          await db
            .getRepository('collections')
            .update({ filter: { name, title }, values: { title: updated }, transaction });
        }
      }
      if (db.getCollection('fields')) {
        const fields = await db.getRepository('fields').find({
          filter: {
            collectionName: { $in: ['transport_runs', 'logistics_work_items', 'shipments', 'shipment_history'] },
            name: { $in: ['shipment_number', 'shipment', 'shipments', 'shipment_created_at'] },
          },
          transaction,
        });
        for (const field of fields) {
          const schema = field.get('uiSchema') as { title?: string } | undefined;
          const title = schema?.title && labels.get(schema.title);
          if (title) await field.update({ uiSchema: { ...schema, title } }, { transaction });
        }
      }
      if (!db.getCollection('flowModels')) return;
      const models = db.getRepository('flowModels') as unknown as Models;
      const options: Options = { transaction, includeAsyncNode: true };
      for (const uid of uids) {
        const model = await models.findModelById(uid, options);
        const patch = model && processLabels(model);
        if (patch) await models.upsertModel(patch, options);
      }
    });
  }
}
