/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { Transaction } from '@nocobase/database';
import { expect, it } from 'vitest';
import { updateWorkspaceCardColumns } from '../20261218020000-workspace-card-columns';
import { workspaceColumn, type WorkspaceFlowTree } from '../../infrastructure/metadata/LogisticsWorkspaceNativeModels';
import { LOGISTICS_WORKSPACE_FIELD_SOURCES } from '../../infrastructure/read-model/LogisticsWorkspaceFields';
import { LOGISTICS_WORKSPACE_VIEW_WITH_COMMENTS_SQL } from '../../infrastructure/read-model/LogisticsWorkspaceViewSql';

it('возвращает недостающую колонку ДТ, оставляя выбранный пользователем заголовок и ширину', async () => {
  const columns = [
    { ...workspaceColumn('invoice', 'logistics_work_items', 'invoice_number'), props: { title: 'Инвойс', width: 213 } },
    { ...workspaceColumn('request', 'logistics_work_items', 'application_number'), props: { title: 'Наш номер ЗВ' } },
  ] as WorkspaceFlowTree[];
  const table = { uid: 'lclogworkspacetable', use: 'TableBlockModel', subModels: { columns } };
  const attached: string[] = [];
  const models = {
    async findModelById() {
      return table;
    },
    async upsertModel(model: Partial<WorkspaceFlowTree> & { uid: string }) {
      const current = columns.find(({ uid }) => model.uid === uid);
      if (current) Object.assign(current, model);
      else if (model.use) columns.push({ ...model, use: model.use });
    },
    async attach(uid: string, { position }: { position: unknown }) {
      expect(position).toEqual({ type: 'after', target: 'invoice' });
      attached.push(uid);
    },
  };
  const options = { transaction: {} as Transaction, includeAsyncNode: true } as const;
  await updateWorkspaceCardColumns(models, options);
  await updateWorkspaceCardColumns(models, options);
  expect(attached).toHaveLength(1);
  expect(columns[0].props).toEqual({ title: 'Номер инвойса', width: 213 });
  expect(columns[1].props?.title).toBe('Наш номер ЗВ');
  expect(columns[2].stepParams?.fieldSettings).toMatchObject({ init: { fieldPath: 'declaration_number' } });
});

it('выводит комментарий декларанта с правами исходной карточки и без быстрого редактирования', () => {
  const comment = LOGISTICS_WORKSPACE_FIELD_SOURCES.find(({ name }) => name === 'declarant_comment');
  expect(comment).toMatchObject({ resource: 'shipments', sourceField: 'declarant_comment', searchable: true });
  expect(comment?.edit).toBeUndefined();
  expect(LOGISTICS_WORKSPACE_VIEW_WITH_COMMENTS_SQL).toContain('shipment.declarant_comment');
});
