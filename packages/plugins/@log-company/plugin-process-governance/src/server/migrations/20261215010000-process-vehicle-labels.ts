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
import { shipmentReferenceTitles } from '../infrastructure/metadata/WorkspaceAssociatedShipmentsTree';
import type { WorkspaceFlowTree } from '../infrastructure/metadata/LogisticsWorkspaceNativeModels';

const labels: Record<string, string> = {
  'Номер рейса': 'Номер машины в CRM',
  'Основной рейсы': 'Исходная машина для реэкспорта',
  'Основной рейс': 'Исходная машина для реэкспорта',
  'Родительские рейсы': 'Исходная машина для реэкспорта',
  'Зависящий рейсы': 'Машины реэкспорта',
  'Дочерние рейсы': 'Машины реэкспорта',
  Рейсы: 'Машины',
  Рейс: 'Машина',
  'История рейсов': 'История машин',
  'Редактирование рейса': 'Редактирование машины',
  'Новый рейс': 'Новая машина',
  'Связи рейсов': 'Реэкспорт',
  'Поставки рейса': 'Поставки машины',
  'Документы рейса': 'Документы машины',
  'Создать рейс': 'Создать машину',
  'Сохранить рейс': 'Сохранить машину',
  'Удалить рейсы и поставки': 'Удалить машины и поставки',
  'Машина, рейс, поставка, клиент, ДТ': 'Машина, госномер, поставка, клиент, ДТ',
};

const modelIds = [
  'lcwsrecordpage',
  'lcwsruntab',
  'lcwsnewruntab',
  'lcwsrunshipments',
  'lcwsdeleteshipment',
  'lclogworknewrun',
  'lclogworksearch',
  ...['lcwscreaterun', 'lcwsrunform', 'lcwssidelinks'].flatMap((prefix) =>
    ['gridsection2', 'save', 'griddocumentsfiles', 'f6input'].map((suffix) => prefix + suffix),
  ),
  ...['lcwscreaterununifiedshipmentfieldpickertable', 'lcwsrunformunifiedshipmentfieldpickertable'].flatMap((prefix) =>
    ['col2', 'ref0', 'ref1', 'ref2'].map((suffix) => prefix + suffix),
  ),
  'lcwsrsassocol2',
  'lcwsrscol2',
];

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<WorkspaceFlowTree | null>;
  upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }, options: Options): Promise<unknown>;
}

export function processModelPatch(node: WorkspaceFlowTree) {
  const { uid, use, props, decoratorProps, stepParams } = node;
  if (use === 'RecordSelectFieldModel' && uid.endsWith('f6input')) return { uid, use: 'ReexportVehicleFieldModel' };
  if (use === 'TableColumnModel') {
    const settings = stepParams?.tableColumnSettings as { title?: { title?: string } } | undefined;
    const field = stepParams?.fieldSettings as { init?: { fieldPath?: string } } | undefined;
    const path = field?.init?.fieldPath?.replace(/\.name$/, '');
    if (!path || !Object.prototype.hasOwnProperty.call(shipmentReferenceTitles, path)) return;
    const current = settings?.title?.title;
    const title = current && current !== 'Название' ? current : shipmentReferenceTitles[path];
    return {
      uid,
      props: { ...props, title },
      stepParams: {
        ...stepParams,
        fieldSettings: { ...field, init: { ...field?.init, fieldPath: path } },
        tableColumnSettings: { ...settings, title: { title }, fieldNames: { label: 'name' } },
      },
    };
  }
  const old = JSON.stringify({ uid, props, decoratorProps, stepParams });
  const updated = JSON.stringify({ uid, props, decoratorProps, stepParams }, (key, value: unknown) =>
    ['title', 'label', 'aria-label', 'searchPlaceholder'].includes(key) &&
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(labels, value)
      ? labels[value]
      : value,
  );
  if (updated !== old) return JSON.parse(updated) as Partial<WorkspaceFlowTree> & { uid: string };
}

export default class extends Migration {
  on = 'afterLoad';
  async up() {
    const db = this.db;
    await db.sequelize.transaction(async (transaction) => {
      if (db.getCollection('desktopRoutes'))
        await db.getRepository('desktopRoutes').update({
          filter: { schemaUid: 'lclogworkspace', title: 'Рейсы и поставки' },
          values: { title: 'Процессы' },
          transaction,
        });
      if (db.getCollection('collections')) {
        for (const [name, title] of [
          ['transport_runs', 'Рейсы'],
          ['transport_run_history', 'История рейсов'],
        ]) {
          await db
            .getRepository('collections')
            .update({ filter: { name, title }, values: { title: labels[title] }, transaction });
        }
      }
      if (db.getCollection('fields')) {
        const fields = await db.getRepository('fields').find({
          filter: {
            collectionName: {
              $in: ['transport_runs', 'transport_run_history', 'vehicles', 'shipments', 'logistics_work_items'],
            },
            name: { $in: ['run', 'runs', 'parent_runs', 'child_runs', 'run_number'] },
          },
          transaction,
        });
        for (const field of fields) {
          const schema = field.get('uiSchema') as { title?: string } | undefined;
          if (schema?.title && Object.prototype.hasOwnProperty.call(labels, schema.title))
            await field.update({ uiSchema: { ...schema, title: labels[schema.title] } }, { transaction });
        }
      }
      if (!db.getCollection('flowModels')) return;
      const models = db.getRepository('flowModels') as unknown as Models;
      const options: Options = { transaction, includeAsyncNode: true };
      for (const uid of modelIds) {
        const node = await models.findModelById(uid, options);
        const patch = node && processModelPatch(node);
        if (!patch) continue;
        await models.upsertModel(patch, options);
        const display = node?.subModels?.field;
        if (
          node?.use === 'TableColumnModel' &&
          display &&
          !Array.isArray(display) &&
          display.use === 'DisplayTextFieldModel'
        ) {
          await models.upsertModel({ uid: display.uid, props: { ...display.props, titleField: 'name' } }, options);
        }
      }
    });
  }
}
