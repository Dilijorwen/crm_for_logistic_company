/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useState } from 'react';
import { FilterActionModel, TableBlockModel } from '@nocobase/client';
import { FlowEngine, FlowViewContextProvider } from '@nocobase/flow-engine';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { emptyFilter } from '../../../../../shared/filterTemplates';
import type { SavedFilter } from '../../../../../shared/filterTemplates';
import { createTemplateFilterModel, isTemplateFilterAllowed } from '../../model/templateFields';
import { TemplateFilterEditor } from '../TemplateFilterEditor';

function tableFixture(configured?: string[]) {
  const flowEngine = new FlowEngine();
  const table = new TableBlockModel({ uid: 'table', use: 'TableBlockModel', flowEngine });
  const fields = ['title', 'client', 'secret'].map((name) => ({
    name,
    interface: 'input',
    filterable: true,
    options: {},
  }));
  const operators = [
    { value: '$eq', label: 'равно' },
    { value: '$null', label: 'пусто', noValue: true },
  ];
  table.context.defineProperty('app', {
    value: {
      dataSourceManager: {
        collectionFieldInterfaceManager: { getFieldInterface: () => ({ filterable: { operators } }) },
      },
    },
  });
  table.context.defineProperty('collection', {
    value: { dataSourceKey: 'main', name: 'shipments', getFields: () => fields },
    meta: {
      title: 'Поставки',
      type: 'object',
      properties: Object.fromEntries(
        fields.map(({ name }) => [
          name,
          { title: name, interface: 'input', type: 'string', uiSchema: { 'x-component': 'Input' } },
        ]),
      ),
    },
  });
  table.context.defineMethod('aclCheck', async ({ fields }: { fields: string[] }) => !fields.includes('secret'));
  if (configured) {
    table.subModels.actions = [
      new FilterActionModel({
        uid: 'filter',
        use: 'FilterActionModel',
        flowEngine,
        props: { filterableFieldNames: configured },
      }),
    ];
  }
  return table;
}

function fixture(initial = emptyFilter(), configured?: string[]) {
  const table = tableFixture(configured);
  const model = { getTemplateFilterModel: () => table, getPersonalizationOwner: () => 'user' };
  const change = vi.fn();
  const user = userEvent.setup();
  let replace: (value: SavedFilter) => void;
  function Editor({ disabled }: { disabled: boolean }) {
    const [value, setValue] = useState(initial);
    replace = setValue;
    const onChange = (next: SavedFilter) => {
      change(next);
      setValue(next);
    };
    return (
      <FlowViewContextProvider context={table.context}>
        <TemplateFilterEditor model={model} value={value} onChange={onChange} disabled={disabled} />
      </FlowViewContextProvider>
    );
  }
  const { rerender } = render(<Editor disabled={false} />);
  return {
    change,
    user,
    disable: () => rerender(<Editor disabled />),
    apply: (next: SavedFilter) => act(() => replace(next)),
  };
}

describe('TemplateFilterEditor', () => {
  it('respects configured fields in status presets, nested groups and association paths', () => {
    const table = tableFixture(['client']);
    const status = { path: 'status', operator: '$eq', value: 'queued' };
    const client = { path: 'client.name', operator: '$eq', value: 'Восток' };
    const preset: SavedFilter = { logic: '$and', items: [status] };
    expect(isTemplateFilterAllowed(tableFixture(), preset)).toBe(true);
    expect(isTemplateFilterAllowed(tableFixture([]), emptyFilter())).toBe(true);
    expect(isTemplateFilterAllowed(tableFixture([]), preset)).toBe(false);
    expect(isTemplateFilterAllowed(table, preset)).toBe(false);
    expect(isTemplateFilterAllowed(table, { logic: '$and', items: [client] })).toBe(true);
    expect(isTemplateFilterAllowed(table, { logic: '$or', items: [client, preset] })).toBe(false);
  });

  it('loads allowed association children on demand and leaves the original table metadata untouched', async () => {
    const table = tableFixture();
    const fields = ['name', 'secret', 'hidden'].map((name) => ({
      name,
      interface: 'input',
      filterable: true,
      options: { hidden: name === 'hidden' },
    }));
    const client = {
      name: 'client',
      interface: 'm2o',
      filterable: true,
      options: { target: 'clients' },
      targetCollection: { name: 'clients', dataSourceKey: 'main', getFields: () => fields },
    };
    const children = vi.fn(async () =>
      Object.fromEntries(fields.map(({ name }) => [name, { type: 'string', title: name }])),
    );
    table.context.defineProperty('collection', {
      value: { name: 'shipments', dataSourceKey: 'main', getFields: () => [client] },
      meta: {
        type: 'object',
        title: 'Поставки',
        properties: { client: { type: 'object', title: 'Клиент', properties: children } },
      },
    });
    const check = vi.fn(
      async ({ resourceName, fields }: { resourceName: string; fields: string[] }) =>
        resourceName !== 'clients' || !fields.includes('secret'),
    );
    table.context.defineMethod('aclCheck', check);
    const model = await createTemplateFilterModel(table);
    const [field] = model?.context.getPropertyMetaTree('{{ ctx.collection }}') ?? [];
    expect(children).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledOnce();
    if (typeof field?.children !== 'function') throw new Error('Expected lazy association fields');
    expect((await field.children()).map(({ paths }) => paths)).toEqual([['collection', 'client', 'name']]);
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ resourceName: 'clients', fields: ['secret'] }));
    const [original] = table.context.getPropertyMetaTree('{{ ctx.collection }}');
    if (typeof original.children !== 'function') throw new Error('Expected the original association fields');
    expect((await original.children()).map(({ name }) => name)).toEqual(['name', 'secret', 'hidden']);
  });

  it.each([
    { source: { appends: ['department.name'] }, target: {}, expected: ['name'] },
    {
      source: { appends: ['department'], except: ['department.name'] },
      target: {},
      expected: ['code', 'manager.name', 'manager.code'],
    },
    { source: { except: ['department.code'] }, target: { fields: ['name', 'code'] }, expected: ['name'] },
    { source: { appends: ['department.name'] }, target: { except: ['name'] }, expected: [] },
    { source: { appends: ['department'], except: ['department'] }, target: {}, expected: null },
    { source: { fields: [], appends: [] }, target: {}, expected: null },
    { source: { appends: ['department.manager.name'] }, target: { appends: ['manager'] }, expected: ['manager.name'] },
    {
      source: { appends: ['department'], except: ['department.manager.code'] },
      target: { appends: ['manager'] },
      expected: ['manager.name'],
    },
  ])('сверяет весь путь связи с правами обеих коллекций: $source, $target', async ({ source, target, expected }) => {
    const flowEngine = new FlowEngine();
    const table = new TableBlockModel({ uid: 'table', use: 'TableBlockModel', flowEngine });
    const fields = ['name', 'code'].map((name) => ({ name, interface: 'input', filterable: true, options: {} }));
    const manager = {
      name: 'manager',
      interface: 'm2o',
      filterable: true,
      options: { target: 'managers' },
      targetCollection: { name: 'managers', dataSourceKey: 'main', getFields: () => fields },
    };
    const department = {
      name: 'department',
      interface: 'm2o',
      filterable: true,
      options: { target: 'departments' },
      targetCollection: { name: 'departments', dataSourceKey: 'main', getFields: () => [...fields, manager] },
    };
    const leaves = Object.fromEntries(fields.map(({ name }) => [name, { type: 'string', title: name }]));
    const children = vi.fn(async () => ({
      ...leaves,
      manager: { type: 'object', title: 'Руководитель', properties: leaves },
    }));
    table.context.defineProperty('collection', {
      value: { name: 'users', dataSourceKey: 'main', getFields: () => [department] },
      meta: {
        type: 'object',
        title: 'Сотрудники',
        properties: { department: { type: 'object', title: 'Отдел', properties: children } },
      },
    });
    table.context.acl.setData({
      resources: ['users', 'departments', 'managers'],
      actionAlias: { list: 'view', get: 'view' },
      actions: { 'users:view': source, 'departments:view': target, 'managers:view': {} },
    });
    const model = await createTemplateFilterModel(table);
    expect(children).not.toHaveBeenCalled();
    if (!expected) {
      expect(model).toBeNull();
      return;
    }
    const [field] = model?.context.getPropertyMetaTree('{{ ctx.collection }}') ?? [];
    if (typeof field?.children !== 'function') throw new Error('Нет полей отдела');
    const paths: string[] = [];
    for (const child of await field.children()) {
      if (child.name !== 'manager') paths.push(child.name);
      else if (typeof child.children === 'function') {
        paths.push(...(await child.children()).map(({ name }) => 'manager.' + name));
      }
    }
    expect(paths).toEqual(expected);
  });

  it('edits nested groups without a filter action, reverts to an empty filter and blocks edits when busy', async () => {
    const initial = emptyFilter();
    const { user, change, disable, apply } = fixture(initial);
    await user.click(await screen.findByText('Add condition group'));
    await user.click(screen.getAllByText('Add condition')[0]);
    expect(change).toHaveBeenLastCalledWith({
      logic: '$and',
      items: [{ logic: '$and', items: [{ path: '', operator: '', value: '' }] }],
    });
    expect(initial).toEqual(emptyFilter());
    change.mockClear();
    apply(emptyFilter());
    expect(screen.queryAllByLabelText('icon-close')).toHaveLength(0);
    expect(change).not.toHaveBeenCalled();
    disable();
    expect(screen.getByRole('button', { name: /Add condition group/ })).toBeDisabled();
  });

  it('switches templates without echoing the previous draft and applies subsequent edits to the new filter', async () => {
    const { user, change, apply } = fixture({
      logic: '$and',
      items: [{ path: 'title', operator: '$eq', value: 'Судно' }],
    });
    await screen.findByText('равно');
    expect(screen.getByDisplayValue('Судно')).toBeInTheDocument();
    const next = { path: 'client', operator: '$eq', value: 'Восток' };
    apply({ logic: '$or', items: [next] });
    await screen.findByText('равно');
    const input = screen.getByDisplayValue('Восток');
    expect(screen.queryByDisplayValue('Судно')).toBeNull();
    expect(change).not.toHaveBeenCalled();
    await user.type(input, '-1');
    expect(change).toHaveBeenLastCalledWith({ logic: '$or', items: [{ ...next, value: 'Восток-1' }] });
    await user.click(screen.getByLabelText('icon-close'));
    expect(change).toHaveBeenLastCalledWith({ logic: '$or', items: [] });
  });

  it('preserves no-value conditions and keeps focus while editing a draft', async () => {
    const noValue = { path: 'client', operator: '$null', noValue: true };
    const condition = { path: 'title', operator: '$eq', value: 'Суд' };
    const initial: SavedFilter = { logic: '$or', items: [noValue, condition] };
    const { user, change } = fixture(initial);
    await screen.findByText('пусто');
    await screen.findByText('равно');
    expect(change).not.toHaveBeenCalled();
    const input = screen.getByDisplayValue('Суд');
    await user.type(input, 'но');
    expect(input).toHaveFocus();
    expect(change).toHaveBeenLastCalledWith({ logic: '$or', items: [noValue, { ...condition, value: 'Судно' }] });
    expect(condition.value).toBe('Суд');
  });

  it('excludes fields denied by the table settings and permissions', async () => {
    fixture(emptyFilter(), ['secret']);
    expect(await screen.findByText('Нет доступных полей для фильтрации')).toBeInTheDocument();
    expect(screen.queryByText('Add condition')).toBeNull();
  });
});
