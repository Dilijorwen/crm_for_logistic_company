/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { DataTypes, type Model, type Transaction } from '@nocobase/database';
import { Migration } from '@nocobase/server';
import transportRuns from '../collections/transportRuns';
import logisticsWorkItems from '../collections/logisticsWorkItems';
import { configureWorkspaceEmployees } from '../infrastructure/metadata/WorkspaceEmployees';
import type { WorkspaceFlowTree } from '../infrastructure/metadata/LogisticsWorkspaceNativeModels';
import { LOGISTICS_WORKSPACE_VIEW_WITH_EMPLOYEES_SQL } from '../infrastructure/read-model/LogisticsWorkspaceViewSql';

type Options = { transaction: Transaction; includeAsyncNode: true };
interface Models {
  findModelById(uid: string, options: Options): Promise<WorkspaceFlowTree | null>;
  upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }, options: Options): Promise<unknown>;
}

const assignments = [
  { role: 'manager', through: 'transport_run_managers', previous: 'Менеджеры' },
  { role: 'declarant', through: 'transport_run_declarants', previous: 'Декларанты' },
] as const;

export default class extends Migration {
  on = 'afterLoad';

  async up() {
    await this.db.sequelize.transaction(async (transaction) => {
      if (this.db.sequelize.getDialect() === 'postgres') await this.updateView(transaction);
      if (this.db.getCollection('fields')) await this.registerFields(transaction);
      if (this.db.getCollection('dataSourcesRolesResourcesActions')) await this.copyFieldRights(transaction);
      if (this.db.getCollection('flowModels')) await this.updateForms({ transaction, includeAsyncNode: true });
    });
  }

  private async updateView(transaction: Transaction) {
    const sequelize = this.db.sequelize;
    const queryInterface = sequelize.getQueryInterface();
    await sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
    const [existing] = await sequelize.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND ((table_name='logistics_work_items' AND column_name IN ('manager_name','declarant_name')) OR (table_name='transport_runs' AND column_name IN ('manager_id','declarant_id')))",
      { transaction },
    );
    const columns = new Set(existing.map((row) => (row as { column_name: string }).column_name));
    for (const { role, through } of assignments) {
      const key = role + '_id';
      if (!columns.has(key))
        await queryInterface.addColumn(
          'transport_runs',
          key,
          {
            type: DataTypes.BIGINT,
            allowNull: true,
            references: { model: 'users', key: 'id' },
            onDelete: 'SET NULL',
          },
          { transaction },
        );
      await sequelize.query(`CREATE INDEX IF NOT EXISTS transport_runs_${key}_idx ON transport_runs (${key})`, {
        transaction,
      });
      // Only a single old assignment has an unambiguous primary. The view marks the completed split.
      if (columns.has(role + '_name')) continue;
      await sequelize.query(
        `
        WITH promoted AS (
          UPDATE transport_runs run SET ${key}=sole.user_id
          FROM (SELECT transport_run_id,min(user_id) AS user_id FROM ${through}
            GROUP BY transport_run_id HAVING count(*)=1) sole
          WHERE run.id=sole.transport_run_id AND run.${key} IS NULL
          RETURNING run.id,run.${key} AS user_id
        )
        DELETE FROM ${through} link USING promoted
        WHERE link.transport_run_id=promoted.id AND link.user_id=promoted.user_id
      `,
        { transaction },
      );
    }
    await sequelize.query(LOGISTICS_WORKSPACE_VIEW_WITH_EMPLOYEES_SQL, { transaction });
  }

  private async registerFields(transaction: Transaction) {
    const fields = this.db.getRepository('fields');
    for (const { role, previous } of assignments) {
      for (const collection of [transportRuns, logisticsWorkItems]) {
        const source = collection.name === transportRuns.name;
        const names = source ? [role + '_id', role, role + 's'] : [role + '_name', role + '_names'];
        for (const name of names) {
          const definition = collection.fields?.find((item) => item.name === name);
          if (!definition) throw new Error('Не найдено поле ответственного сотрудника ' + name);
          const filter = { collectionName: collection.name, name };
          const saved = await fields.findOne({ filter, transaction });
          if (!saved) {
            await fields.create({
              values: { key: 'lc' + (source ? 'run' : 'work') + name.replaceAll('_', ''), ...filter, ...definition },
              transaction,
              hooks: false,
            });
            continue;
          }
          const schema = saved.get('uiSchema') as { title?: string } | undefined;
          if (schema?.title === previous && name.endsWith('s')) {
            await saved.update(
              { uiSchema: { ...schema, title: definition.uiSchema?.title } },
              { transaction, hooks: false },
            );
          }
        }
      }
    }
  }

  private async copyFieldRights(transaction: Transaction) {
    const resources = this.db.getRepository('dataSourcesRolesResources');
    const actions = this.db.getRepository('dataSourcesRolesResourcesActions');
    for (const name of ['transport_runs', 'logistics_work_items']) {
      const rules: Model[] = await resources.find({ filter: { dataSourceKey: 'main', name }, transaction });
      if (!rules.length) continue;
      const permissions: Model[] = await actions.find({
        filter: {
          rolesResourceId: { $in: rules.map((r) => r.get('id')) },
          name: { $in: ['view', 'create', 'update'] },
        },
        transaction,
      });
      for (const action of permissions) {
        const fields: unknown = action.get('fields');
        if (!Array.isArray(fields)) continue;
        const next = new Set(fields);
        for (const { role } of assignments) {
          const field = name === 'transport_runs' ? role : role + '_name';
          if (next.has(field + 's')) next.add(field);
        }
        if (next.size !== fields.length) await action.update({ fields: [...next] }, { transaction });
      }
    }
  }

  private async updateForms(options: Options) {
    const models = this.db.getRepository('flowModels') as unknown as Models;
    for (const uid of ['lcwscreaterungrid', 'lcwsrunformgrid']) {
      const grid = await models.findModelById(uid, options);
      if (!grid) continue;
      const { added, updated } = configureWorkspaceEmployees(grid);
      for (const field of updated) await models.upsertModel({ uid: field.uid, use: field.use }, options);
      for (const item of added) await models.upsertModel(item, options);
      if (added.length)
        await models.upsertModel(
          { uid, stepParams: grid.stepParams, ...(grid.props ? { props: grid.props } : {}) },
          options,
        );
    }
    const search = await models.findModelById('lclogworksearch', options);
    const names = search?.props?.searchableFieldNames;
    if (!search || !Array.isArray(names)) return;
    const extra = ['manager_name', 'declarant_name'].filter(
      (field) => names.includes(field + 's') && !names.includes(field),
    );
    if (extra.length)
      await models.upsertModel(
        { uid: search.uid, props: { ...search.props, searchableFieldNames: [...names, ...extra] } },
        options,
      );
  }
}
