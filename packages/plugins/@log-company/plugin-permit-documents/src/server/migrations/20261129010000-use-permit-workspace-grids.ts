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

const GRID_MODEL = 'PermitDocumentsPageGridModel';

const layouts = {
  permit_documents: {
    order: [
      'internal_number',
      'name',
      'category',
      'document_type',
      'status',
      'period_from',
      'period_until',
      'product_information',
      'related_document',
      'last_checked_at',
      'technical_regulations',
    ],
    columns: [
      { field: 'category', use: 'DisplayEnumFieldModel', width: 110 },
      { field: 'period_from', use: 'DisplayDateTimeFieldModel', width: 104 },
      { field: 'period_until', use: 'DisplayDateTimeFieldModel', width: 104 },
    ],
  },
  technical_regulations: {
    order: ['doc_num', 'name', 'fsa_id', 'permit_documents'],
    columns: [{ field: 'fsa_id', use: 'DisplayNumberFieldModel', width: 112 }],
  },
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function binding(options: Record<string, unknown>, group: string) {
  return record(record(record(options.stepParams)[group]).init);
}

export default class UsePermitWorkspaceGrids extends Migration {
  on = 'afterLoad';

  async up(): Promise<void> {
    if (!this.db.getCollection('desktopRoutes') || !this.db.getCollection('flowModelTreePath')) return;
    await this.db.sequelize.transaction(async (transaction) => {
      const grids = await this.findGrids(transaction);
      for (const grid of grids) {
        const options = record(grid.get('options'));
        if (options.use !== 'BlockGridModel') continue;
        const tables = await this.children([String(grid.get('uid'))], transaction);
        let hasPermitTable = false;
        for (const table of tables) {
          const tableOptions = record(table.get('options'));
          const init = binding(tableOptions, 'resourceSettings');
          if (tableOptions.use !== 'TableBlockModel' || (init.dataSourceKey ?? 'main') !== 'main') continue;
          if (init.collectionName !== 'permit_documents' && init.collectionName !== 'technical_regulations') continue;
          await this.configureColumns(String(table.get('uid')), init.collectionName, transaction);
          hasPermitTable = true;
        }
        if (hasPermitTable) await grid.update({ options: { ...options, use: GRID_MODEL } }, { transaction });
      }
    });
  }

  async down(): Promise<void> {
    if (!this.db.getCollection('desktopRoutes') || !this.db.getCollection('flowModelTreePath')) return;
    await this.db.sequelize.transaction(async (transaction) => {
      for (const grid of await this.findGrids(transaction)) {
        const options = record(grid.get('options'));
        if (options.use === GRID_MODEL) {
          await grid.update({ options: { ...options, use: 'BlockGridModel' } }, { transaction });
        }
      }
    });
  }

  private async findGrids(transaction: Transaction): Promise<Model[]> {
    const routes = this.db.getRepository('desktopRoutes');
    const groups: Model[] = await routes.find({
      filter: { type: 'group', title: 'Разрешительные документы' },
      transaction,
    });
    if (!groups.length) return [];
    const pages: Model[] = await routes.find({
      filter: { type: 'flowPage', parentId: { $in: groups.map((group) => group.get('id')) } },
      transaction,
    });
    if (!pages.length) return [];
    const tabs: Model[] = await routes.find({
      filter: { type: 'tabs', parentId: { $in: pages.map((page) => page.get('id')) } },
      transaction,
    });
    const anchors = [...pages, ...tabs].map((route) => String(route.get('schemaUid')));
    return this.children(anchors, transaction);
  }

  private async children(anchors: string[], transaction: Transaction): Promise<Model[]> {
    const paths: Model[] = await this.db.getRepository('flowModelTreePath').find({
      filter: { ancestor: { $in: anchors }, depth: 1 },
      transaction,
    });
    if (!paths.length) return [];
    return this.db.getRepository('flowModels').find({
      filter: { uid: { $in: paths.map((path) => path.get('descendant')) } },
      transaction,
    });
  }

  private async configureColumns(
    tableUid: string,
    collectionName: keyof typeof layouts,
    transaction: Transaction,
  ): Promise<void> {
    const repository = this.db.getRepository('flowModels') as unknown as {
      upsertModel(options: Record<string, unknown>, context: { transaction: Transaction }): Promise<unknown>;
    };
    const layout = layouts[collectionName];
    const children = await this.children([tableUid], transaction);
    const configured = new Map<string, string>();
    for (const child of children) {
      const options = record(child.get('options'));
      const { fieldPath } = binding(options, 'fieldSettings');
      if (options.use === 'TableColumnModel' && typeof fieldPath === 'string') {
        if (!configured.has(fieldPath)) configured.set(fieldPath, String(child.get('uid')));
      }
    }
    for (const column of layout.columns) {
      if (configured.has(column.field)) continue;
      const uid = tableUid + '-workspace-' + column.field;
      await repository.upsertModel(
        {
          uid,
          use: 'TableColumnModel',
          parentId: tableUid,
          subKey: 'columns',
          subType: 'array',
          stepParams: {
            fieldSettings: { init: { dataSourceKey: 'main', collectionName, fieldPath: column.field } },
            tableColumnSettings: { model: { use: column.use }, width: { width: column.width } },
          },
        },
        { transaction },
      );
      configured.set(column.field, uid);
    }

    const paths: Model[] = await this.db.getRepository('flowModelTreePath').find({
      filter: { ancestor: tableUid, depth: 1 },
      sort: ['sort', 'descendant'],
      transaction,
    });
    const byUid = new Map(paths.map((path) => [String(path.get('descendant')), path]));
    const ordered = layout.order.flatMap((key) => {
      const uid = configured.get(key);
      const path = uid && byUid.get(uid);
      return path ? [path] : [];
    });
    const known = new Set(ordered);
    const columnUids = new Set(
      children
        .filter((child) => record(child.get('options')).subKey === 'columns')
        .map((child) => String(child.get('uid'))),
    );
    ordered.push(...paths.filter((path) => !known.has(path) && columnUids.has(String(path.get('descendant')))));
    for (const [index, path] of ordered.entries()) await path.update({ sort: index + 1 }, { transaction });
  }
}
