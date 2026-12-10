/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to https://www.nocobase.com/agreement.
 */

import React from 'react';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { DataSourceManager, FlowEngine, type ModelConstructor } from '@nocobase/flow-engine';
import { TableBlockModel } from '@nocobase/client';
import { expect, it, vi } from 'vitest';
import { PermitDocumentsPageGridModel } from '../../model/PermitDocumentsPageGridModel';
import { decoratePermitTable } from '../PermitWorkspaceTable';

type TestRecord = { id: string; workspace_manual?: boolean; category?: string };
type TestColumn = {
  key: string;
  title?: React.ReactNode;
  dataIndex?: keyof TestRecord;
  render?: (value: unknown, record: TestRecord, index: number) => React.ReactNode;
};

function TestTable({ columns, dataSource }: { columns: TestColumn[]; dataSource: TestRecord[] }) {
  return (
    <table>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column.key}>{column.title}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {dataSource.map((record, index) => (
          <tr key={record.id}>
            {columns.map((column) => {
              const value = column.dataIndex ? record[column.dataIndex] : undefined;
              return <td key={column.key}>{column.render ? column.render(value, record, index) : value}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function createWorkspace(collectionName = 'permit_documents') {
  const engine = new FlowEngine();
  engine.registerModels({
    PermitDocumentsPageGridModel,
    TableBlockModel: TableBlockModel as unknown as ModelConstructor,
  });
  const manager = new DataSourceManager();
  manager.setFlowEngine(engine);
  manager.addDataSource({ key: 'main' });
  manager.getDataSource('main').addCollection({ name: collectionName, filterTargetKey: 'id' });
  engine.context.defineProperty('dataSourceManager', { value: manager });
  const request = vi.fn().mockResolvedValue({});
  const aclCheck = vi.fn().mockResolvedValue(true);
  engine.context.defineProperty('api', { value: { request } });
  engine.context.defineMethod('aclCheck', aclCheck);
  const grid = engine.createModel<PermitDocumentsPageGridModel>({ use: 'PermitDocumentsPageGridModel' });
  const table = grid.addSubModel<TableBlockModel>('items', {
    use: 'TableBlockModel',
    stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName } } },
  });
  const refresh = vi.spyOn(table.resource, 'refresh').mockResolvedValue();
  return { grid, table, refresh, request, aclCheck };
}

function renderWorkspace(table: TableBlockModel, record: TestRecord = { id: '42', category: 'ordinary' }) {
  return render(
    <App>
      {decoratePermitTable(
        <>
          <button type="button">Штатное действие</button>
          <TestTable dataSource={[record]} columns={[{ key: 'id', title: 'Документ', dataIndex: 'id' }]} />
        </>,
        table,
      )}
    </App>,
  );
}

it('filters the first native list by active section and composes subsequent tabs with other filters', async () => {
  const { grid, table, refresh, aclCheck } = createWorkspace();
  aclCheck.mockResolvedValue(false);
  table.resource.addFilterGroup('search', { name: { $includes: 'кабель' } });
  table.resource.addFilterGroup('template', { category: { $eq: 'ordinary' } });
  await grid.onDispatchEventStart('beforeRender');
  expect(table.resource.getFilter()).toEqual({
    $and: expect.arrayContaining([
      { workspace_section: { $eq: 'active' } },
      { name: { $includes: 'кабель' } },
      { category: { $eq: 'ordinary' } },
    ]),
  });
  table.resource.setPage(3);
  table.resource.setSort(['-internal_number']);
  const view = renderWorkspace(table);
  expect(screen.getByRole('tab', { name: 'Действующие' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('button', { name: 'Штатное действие' })).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Архив' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Архив' })).toHaveAttribute('aria-selected', 'true'));
  expect(refresh).toHaveBeenCalledOnce();
  expect(table.resource.getPage()).toBe(1);
  expect(table.resource.getSort()).toEqual(['-internal_number']);
  expect(table.resource.getFilter()).toEqual({
    $and: expect.arrayContaining([
      { workspace_section: { $eq: 'archived' } },
      { name: { $includes: 'кабель' } },
      { category: { $eq: 'ordinary' } },
    ]),
  });
  view.unmount();
  renderWorkspace(table);
  expect(screen.getByRole('tab', { name: 'Архив' })).toHaveAttribute('aria-selected', 'true');
});

it('keeps the previous section and page if a tab request fails', async () => {
  const { grid, table, refresh, aclCheck } = createWorkspace();
  aclCheck.mockResolvedValue(false);
  refresh.mockRejectedValueOnce(new Error('List request failed'));
  await grid.onDispatchEventStart('beforeRender');
  table.resource.setPage(2);
  renderWorkspace(table);

  fireEvent.click(screen.getByRole('tab', { name: 'Возобновлённые' }));
  expect(await screen.findByText('Не удалось загрузить документы выбранной вкладки')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Действующие' })).toHaveAttribute('aria-selected', 'true');
  expect(table.resource.getPage()).toBe(2);
  expect(table.resource.getFilter()).toEqual({ $and: [{ workspace_section: { $eq: 'active' } }] });
});

it('leaves the technical regulations table outside workflow filtering', async () => {
  const { grid, table } = createWorkspace('technical_regulations');
  await grid.onDispatchEventStart('beforeRender');
  renderWorkspace(table);
  expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  expect(table.resource.getFilter()).toBeUndefined();
  expect(screen.getByRole('button', { name: 'Скопировать всю строку' })).toBeVisible();
});

it('archives a record and returns it to active through the native filtered table', async () => {
  const { grid, table, request, refresh, aclCheck } = createWorkspace();
  await grid.onDispatchEventStart('beforeRender');
  table.resource.setMeta({ allowedActions: { update: ['42'] } });
  renderWorkspace(table, { id: '42', category: 'ordinary', workspace_manual: true });

  expect(screen.getByText('Ручной перенос')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Действия для документа 42' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'В архив' }));
  await waitFor(() => {
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: '/permit_documents:moveWorkspaceSection',
        method: 'post',
        params: { filterByTk: '42' },
        data: { section: 'archived' },
      }),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  expect(aclCheck).toHaveBeenCalledWith(
    expect.objectContaining({
      resourceName: 'permit_documents',
      actionName: 'update',
      recordPkValue: '42',
      allowedActions: { update: ['42'] },
    }),
  );
  fireEvent.click(screen.getByRole('tab', { name: 'Архив' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Архив' })).toHaveAttribute('aria-selected', 'true'));
  fireEvent.click(await screen.findByRole('button', { name: 'Действия для документа 42' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Вернуть в действующие' }));
  await waitFor(() => {
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ data: { section: 'active' } }));
    expect(refresh).toHaveBeenCalledTimes(3);
  });
});

it('does not expose workflow operations without permission to update the row', async () => {
  const { grid, table, aclCheck } = createWorkspace();
  aclCheck.mockResolvedValue(false);
  await grid.onDispatchEventStart('beforeRender');
  renderWorkspace(table);
  await waitFor(() => expect(aclCheck).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Действия для документа 42' })).not.toBeInTheDocument();
});

it('reuses registry synchronization and refreshes the current section after a manual check', async () => {
  const { grid, table, refresh, request } = createWorkspace();
  await grid.onDispatchEventStart('beforeRender');
  request.mockResolvedValueOnce({ data: { data: { syncStatus: 'SUCCESS' } } });
  renderWorkspace(table);

  fireEvent.click(await screen.findByRole('button', { name: 'Действия для документа 42' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Проверить сейчас' }));
  await waitFor(() => {
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/permit_documents:sync/42', method: 'post', skipNotify: true }),
    );
    expect(refresh).toHaveBeenCalledOnce();
  });
  expect(screen.getByText('Документ проверен. Сведения обновлены.')).toBeVisible();
});

it('offers only a manual move for a voluntary document in the active section', async () => {
  const { grid, table } = createWorkspace();
  await grid.onDispatchEventStart('beforeRender');
  renderWorkspace(table, { id: '42', category: 'voluntary' });

  fireEvent.click(await screen.findByRole('button', { name: 'Действия для документа 42' }));
  expect(await screen.findByRole('menuitem', { name: 'В архив' })).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'Проверить сейчас' })).not.toBeInTheDocument();
});

it.each([true, false])('checks search result row permissions on demand (%s)', async (editable) => {
  const { grid, table, request, aclCheck } = createWorkspace();
  await grid.onDispatchEventStart('beforeRender');
  table.resource.addRequestParameter('searchTerm', 'кабель');
  table.resource.setMeta({ allowedActions: { view: ['80'], update: ['80'] } });
  const scope = { view: ['42'], update: editable ? ['42'] : [] };
  request.mockResolvedValueOnce({ data: { meta: { allowedActions: scope } } });
  aclCheck.mockImplementation(async ({ allowedActions }) => !allowedActions || allowedActions.update.includes('42'));
  renderWorkspace(table);

  const trigger = await screen.findByRole('button', { name: 'Действия для документа 42' });
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  if (editable) {
    expect(await screen.findByRole('menuitem', { name: 'В архив' })).toBeInTheDocument();
  } else {
    expect(await screen.findByText('Недостаточно прав для изменения этого документа.')).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'В архив' })).not.toBeInTheDocument();
  }
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({
      url: '/permit_documents:get',
      params: { filterByTk: '42', fields: ['id'] },
      headers: { 'X-Data-Source': 'main', 'X-With-ACL-Meta': 'true' },
    }),
  );
});
