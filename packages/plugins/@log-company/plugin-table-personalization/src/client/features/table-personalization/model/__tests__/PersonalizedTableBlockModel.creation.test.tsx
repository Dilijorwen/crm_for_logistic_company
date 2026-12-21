/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import type { TableProps } from 'antd';
import { Application, TableActionsColumnModel, TableBlockModel, TableSelectModel } from '@nocobase/client';
import type { CreateModelOptions, ModelConstructor } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';
import { PluginTablePersonalizationClient } from '../../../../app/plugin';
import { PersonalizedTableBlockModel, PersonalizedTableSelectModel } from '../PersonalizedTableBlockModel';
import { TableTemplatesBlockModel } from '../../../../widgets/table-templates';
import { ColumnSettingsButton } from '../../ui/ColumnSettingsButton';

async function scenario(collectionName?: string, loadPlugin = true) {
  const app = new Application();
  const engine = app.flowEngine;
  engine.context.defineProperty('app', { value: app });
  engine.context.defineProperty('view', {
    value: { inputArgs: { dataSourceKey: 'main', collectionName, filterByTk: 'run-1' } },
  });
  const source = engine.dataSourceManager.getDataSource('main');
  if (!source) throw new Error('Expected the main data source');
  source.addCollection({
    name: 'shipments',
    title: 'Поставки',
    filterTargetKey: 'id',
    fields: [{ name: 'id', type: 'string', interface: 'input' }],
  });
  source.addCollection({
    name: 'transport_runs',
    title: 'Рейсы',
    filterTargetKey: 'id',
    fields: [
      { name: 'id', type: 'string', interface: 'input' },
      {
        name: 'shipments',
        title: 'Поставки',
        type: 'hasMany',
        interface: 'o2m',
        target: 'shipments',
        sourceKey: 'id',
        foreignKey: 'transportRunId',
      },
    ],
  });
  engine.registerModels({ TableBlockModel, TableActionsColumnModel, TableSelectModel });
  const plugin = new PluginTablePersonalizationClient({}, app);
  if (loadPlugin) await plugin.load();
  const RegisteredTable = engine.getModelClass('TableBlockModel') as typeof TableBlockModel;
  const parent = engine.createModel({ use: 'FlowModel' });
  return { app, engine, plugin, RegisteredTable, context: parent.context };
}

function expectStandardTable(options: CreateModelOptions, collectionName: string) {
  expect(options).toMatchObject({
    use: 'TableBlockModel',
    subModels: { columns: [{ use: 'TableActionsColumnModel' }] },
    stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName } } },
  });
}

describe('registered TableBlockModel designer creation', () => {
  it('retains the native menu label, search, group, sorting and creation factory', async () => {
    const { RegisteredTable } = await scenario();
    expect(RegisteredTable).toBe(TableTemplatesBlockModel);
    expect(RegisteredTable.meta).toEqual(TableBlockModel.meta);
    expect(RegisteredTable.meta).toMatchObject({ searchable: true, sort: 300 });
  });

  it.each([false, true])('creates a native actions column from the collection menu (plugin=%s)', async (loadPlugin) => {
    const { engine, RegisteredTable, context } = await scenario(undefined, loadPlugin);
    const items = await RegisteredTable.defineChildren(context);
    const item = items.find((candidate) => candidate.label === 'Рейсы');
    expect(item).toBeDefined();
    const options = item.createModelOptions as CreateModelOptions;
    expectStandardTable(options, 'transport_runs');
    const table = engine.createModel(options);
    if (!(table instanceof TableBlockModel)) throw new Error('Expected a standard table');
    expect(table).toBeInstanceOf(loadPlugin ? PersonalizedTableBlockModel : TableBlockModel);
    expect(table.subModels.columns[0]).toBeInstanceOf(TableActionsColumnModel);
    expect(table.subModels.columns[0].parent).toBe(table);
    expect(table.getAclActionName()).toBe('view');
  });

  it('creates an associated table with the native source record binding and actions column', async () => {
    const { engine, RegisteredTable, context } = await scenario('transport_runs');
    const items = await RegisteredTable.defineChildren(context);
    const associated = items.find((item) => item.label === 'Associated records');
    const item = associated.children().find((candidate: { label: string }) => candidate.label === 'Поставки');
    const options = item.createModelOptions as CreateModelOptions;
    expectStandardTable(options, 'shipments');
    expect(options.stepParams).toMatchObject({
      resourceSettings: {
        init: { associationName: 'transport_runs.shipments', sourceId: '{{ctx.view.inputArgs.filterByTk}}' },
      },
    });
    const table = engine.createModel(options);
    if (!(table instanceof PersonalizedTableBlockModel)) throw new Error('Expected a personalized table');
    expect(table.subModels.columns[0]).toBeInstanceOf(TableActionsColumnModel);
    expect(table.getResourceSettingsInitParams().associationName).toBe('transport_runs.shipments');
  });

  it('places column settings before select-all without changing the designer header', async () => {
    const { engine } = await scenario();
    const table = engine.createModel({
      uid: 'table-with-selection',
      use: 'TableBlockModel',
      stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'transport_runs' } } },
    });
    if (!(table instanceof PersonalizedTableBlockModel)) throw new Error('Expected a personalized table');
    let designer = false;
    table.context.defineProperty('flowSettingsEnabled', { get: () => designer, cache: false });
    const selection: NonNullable<TableProps['rowSelection']> = table.rowSelectionProps;
    const checkbox = <input type="checkbox" />;
    if (typeof selection.columnTitle !== 'function') throw new Error('Expected a selection header');
    const header = selection.columnTitle(checkbox);
    if (!React.isValidElement<{ children: React.ReactNode[] }>(header)) throw new Error('Expected header controls');
    const settingsButton = header.props.children[0];
    if (!React.isValidElement<{ model: PersonalizedTableBlockModel }>(settingsButton))
      throw new Error('Expected column settings');
    expect(settingsButton.type).toBe(ColumnSettingsButton);
    expect(settingsButton.props.model).toBe(table);
    expect(header.props.children[1]).toBe(checkbox);
    selection.hideSelectAll = true;
    const headerWithoutSelection = selection.columnTitle(checkbox);
    if (!React.isValidElement<{ children: React.ReactNode[] }>(headerWithoutSelection))
      throw new Error('Expected header control');
    const withoutCheckbox = headerWithoutSelection.props.children[0];
    expect(React.isValidElement(withoutCheckbox) && withoutCheckbox.type).toBe(ColumnSettingsButton);
    expect(headerWithoutSelection.props.children[1]).toBeFalsy();
    selection.hideSelectAll = false;
    designer = true;
    expect(selection.columnTitle(checkbox)).toBe(checkbox);
  });

  it('reserves the row drag handle space for saved and late table settings', async () => {
    const { engine } = await scenario();
    const table = engine.createModel({
      uid: 'table-with-drag-sort',
      use: 'TableBlockModel',
      stepParams: {
        resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'transport_runs' } },
        tableSettings: { dragSort: { dragSort: true }, dragSortBy: { dragSortBy: 'sort' } },
      },
    });
    if (!(table instanceof PersonalizedTableBlockModel)) throw new Error('Expected a personalized table');
    const selection: NonNullable<TableProps['rowSelection']> = table.rowSelectionProps;
    expect({ ...selection }.columnWidth).toBe(88);
    table.setProps('dragSort', false);
    expect(selection.columnWidth).toBe(64);
    table.setProps({ dragSort: true, dragSortBy: null });
    expect(selection.columnWidth).toBe(64);
    table.setProps('dragSortBy', 'sort');
    expect(selection.columnWidth).toBe(88);
  });

  it('keeps the other-records menu and independent collection resource binding', async () => {
    const { RegisteredTable, context } = await scenario('transport_runs');
    const items = await RegisteredTable.defineChildren(context);
    const others = items.find((item) => item.label === 'Other records');
    const item = others.children.find((candidate: { label: string }) => candidate.label === 'Поставки');
    const options = item.createModelOptions as CreateModelOptions;
    expectStandardTable(options, 'shipments');
    expect(options.stepParams?.resourceSettings?.init).not.toHaveProperty('associationName');
    expect(options.stepParams?.resourceSettings?.init).not.toHaveProperty('sourceId');
  });

  it('does not rewrite existing column, search, row-action or resource settings on reload', async () => {
    const { engine } = await scenario();
    const table = engine.createModel({
      uid: 'existing-table',
      use: 'TableBlockModel',
      stepParams: {
        resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'transport_runs' } },
        tableSettings: { pageSize: { pageSize: 50 } },
      },
      subModels: {
        columns: [
          { uid: 'existing-column', use: 'FlowModel', props: { width: 160, fixed: 'left' } },
          {
            uid: 'existing-actions',
            use: 'TableActionsColumnModel',
            subModels: { actions: [{ uid: 'existing-edit', use: 'FlowModel', props: { title: 'Редактировать' } }] },
          },
        ],
        actions: [
          {
            uid: 'existing-search',
            use: 'FlowModel',
            stepParams: { collectionSearchSettings: { fields: { fieldNames: ['id'] } } },
          },
        ],
      },
    });
    const serialized = table.serialize();
    const { engine: reloadEngine } = await scenario();
    const reloaded = reloadEngine.createModel(serialized as CreateModelOptions);
    if (!(reloaded instanceof PersonalizedTableBlockModel)) throw new Error('Expected a personalized table');
    expect(reloaded.serialize()).toEqual(serialized);
    expect(reloaded.subModels.columns.map((column) => column.uid)).toEqual(['existing-column', 'existing-actions']);
  });

  it('personalizes only opted-in selectors and preserves native row selection without templates', async () => {
    const { engine, plugin } = await scenario('shipments');
    const onChange = vi.fn();
    const columnTitle = vi.fn(() => 'Свой заголовок');
    engine.context.defineProperty('view', {
      value: {
        inputArgs: {
          collectionName: 'shipments',
          rowSelectionProps: { onChange, columnTitle },
          associatedRecords: [{ id: 'existing' }],
        },
      },
    });
    function selector(uid: string, personalizeColumns: boolean) {
      const model = engine.createModel({
        uid,
        use: 'TableSelectModel',
        props: { personalizeColumns },
        stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'shipments' } } },
      });
      if (!(model instanceof PersonalizedTableSelectModel) || !(model instanceof TableSelectModel)) {
        throw new Error('Expected a personalized table selector');
      }
      return model;
    }
    const picker = selector('shipment-picker', true);
    expect(picker.rowSelectionProps).toMatchObject({ onChange });
    const selection: NonNullable<TableProps['rowSelection']> = picker.rowSelectionProps;
    if (typeof selection.columnTitle !== 'function') throw new Error('Expected the personalized column title');
    selection.columnTitle('checkbox');
    expect(columnTitle).toHaveBeenCalledWith('checkbox');
    expect(JSON.stringify(picker.resource.getFilter())).toContain('"id.$ne":["existing"]');
    expect(picker).not.toBeInstanceOf(TableTemplatesBlockModel);
    expect(picker.getPersonalizationIdentity()).toEqual({ tableUid: 'shipment-picker', referencePath: [] });
    const nativePicker = selector('another-picker', false);
    const nativeSelection: NonNullable<TableProps['rowSelection']> = nativePicker.rowSelectionProps;
    expect(nativeSelection.columnTitle).toBe(columnTitle);
    const newDialog = vi.fn(() => Promise.resolve());
    picker.context.defineProperty('viewer', { value: { dialog: newDialog } });
    nativePicker.context.defineProperty('viewer', { value: { dialog: newDialog } });
    await nativePicker.openPersonalizationSettings();
    expect(newDialog).not.toHaveBeenCalled();
    await picker.openPersonalizationSettings();
    expect(newDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Колонки' }));
    await plugin.unload();
    expect(engine.getModelClass('TableSelectModel')).toBe(TableSelectModel);
    expect(engine.getModelClass('TableBlockModel')).toBe(TableBlockModel);
  });

  it('rejects another table extension without replacing its registration', async () => {
    const { engine, plugin } = await scenario(undefined, false);
    class OtherTableExtension extends TableBlockModel {}
    engine.registerModels({ TableBlockModel: OtherTableExtension as ModelConstructor });
    await expect(plugin.load()).rejects.toThrow('TableBlockModel is already extended by another plugin.');
    expect(engine.getModelClass('TableBlockModel')).toBe(OtherTableExtension);
  });
});
