/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { Space } from 'antd';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { FilterActionModel, TableColumnModel } from '@nocobase/client';
import { FlowEngine } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';
import { TableTemplatesBlockModel } from '../TableTemplatesBlockModel';
import { TableViewResource } from '../TableViewResource';
import {
  FilterTemplatesToolbar,
  SavedFilterActionModel,
  TableTemplatesButton,
} from '../../../../features/filter-templates';
import { ColumnSettingsButton } from '../../../../features/table-personalization/ui/ColumnSettingsButton';
import type { TablePersonalization } from '../../../../../shared/contracts';
import type { FilterTemplate } from '../../../../../shared/filterTemplates';
import { emptyFilter } from '../../../../../shared/filterTemplates';

function elements(node: React.ReactNode): React.ReactElement<{ children?: React.ReactNode }>[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<{ children?: React.ReactNode }>(child) ? [child, ...elements(child.props.children)] : [],
  );
}

function setFilterAction(table: TableTemplatesBlockModel, filter: FilterActionModel, configured = true) {
  filter.context.defineProperty('blockModel', { value: table });
  table.subModels.actions = configured ? [filter] : [];
}

function fixture(withFilter = true) {
  const engine = new FlowEngine();
  const data: TablePersonalization = {
    schemaSignature: 'a'.repeat(64),
    columns: ['first', 'second'].map((uid) => ({ uid, title: uid, fieldPath: uid, fixed: 'normal' })),
    settings: {
      version: 1,
      columnOrder: ['second', 'first'],
      hiddenColumnUids: ['first'],
      columnWidths: { second: 330 },
    },
  };
  const request = vi.fn().mockResolvedValue({ data: { data } });
  engine.context.defineProperty('api', { value: { request, auth: { role: 'root' } } });
  engine.context.defineProperty('user', { value: { id: 'user' } });
  engine.context.defineProperty('acl', { value: { data: {} } });
  const table = new TableTemplatesBlockModel({ uid: 'table', use: 'TableBlockModel', flowEngine: engine });
  table.context.defineProperty('themeToken', { value: { margin: 16, marginXXS: 4, controlHeight: 32 } });
  const resource = table.createResource(table.context, { dataSourceKey: 'main', collectionName: 'records' });
  if (!(resource instanceof TableViewResource)) throw new Error('Expected the view resource');
  table.context.defineProperty('resource', { value: resource });
  const refresh = vi.spyOn(resource, 'refresh').mockResolvedValue(undefined);
  table.subModels.columns = ['first', 'second'].map((uid) => {
    const column = new TableColumnModel({ uid, use: 'TableColumnModel', flowEngine: engine, props: { width: 120 } });
    vi.spyOn(column, 'getColumnProps').mockReturnValue({ key: uid, width: 120 });
    return column;
  });
  const filter = new FilterActionModel({
    uid: 'filter',
    use: 'FilterActionModel',
    flowEngine: engine,
    props: { position: 'left' },
  });
  setFilterAction(table, filter, withFilter);
  return { table, resource, filter, request, data, refresh };
}

const template: FilterTemplate = {
  id: 'template',
  name: 'Мой вид',
  revision: 1,
  filter: { logic: '$and', items: [{ path: 'first', operator: '$eq', value: 'test' }] },
  columnSettings: {
    version: 1,
    columnOrder: ['second', 'first'],
    hiddenColumnUids: ['first'],
    columnWidths: { second: 250 },
  },
};

describe('table templates and column personalization integration', () => {
  it('orders status presets by the field before pagination, with re-export immediately after expertise', async () => {
    const { table, request } = fixture();
    const statuses = [
      'queue',
      'in_work',
      'knr',
      'in_russia',
      'warehouse',
      'submission',
      'clearance',
      'inspection',
      'expertise',
      'release_application',
      'release',
      'release_guarantee_prepare',
      'release_guarantee_badis_answer',
      'release_guarantee_to_customs',
      'release_guarantee_wait_customs',
      'release_security_ktc',
      'release_security_cost_accepted',
      're_export',
    ];
    const options = statuses.map((value) => ({ value }));
    table.context.defineProperty('collection', {
      value: { getField: (name: string) => (name === 'status' ? { enum: options } : undefined) },
    });
    const presets = statuses.map(
      (value): FilterTemplate => ({
        ...template,
        id: value,
        name: value === 'queue' ? 'Я переименовал очередь' : value,
        filter: { logic: '$and', items: [{ path: 'status', operator: '$eq', value }] },
      }),
    );
    const custom = { ...template, id: 'custom', name: 'Мои заявки', filter: emptyFilter() };
    const templates = [custom, ...presets.reverse(), template];
    request.mockResolvedValueOnce({ data: { data: { templates, schemaSignature: 'abc' } } });

    await table.templates.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());

    const ids = table.templates.state.data?.templates.map(({ id }) => id);
    expect(ids?.slice(0, 9)).toEqual(statuses.slice(0, 9));
    expect(ids?.slice(9, 18)).toEqual(['re_export', ...statuses.slice(9, -1)]);
    expect(ids?.slice(18)).toEqual(['custom', template.id]);
    expect(options.map(({ value }) => value)).toEqual(statuses);
  });

  it('uses the configured status color for a template filtered by a single status', () => {
    const { table } = fixture();
    table.context.defineProperty('collection', {
      value: {
        getField: (name: string) => (name === 'status' ? { enum: [{ value: 'queue', color: '#64748B' }] } : undefined),
      },
    });
    const condition = { path: 'status', operator: '$eq', value: 'queue' };
    const filter = { logic: '$and' as const, items: [condition] };

    expect(table.getTemplateColor({ ...template, filter })).toBe('#64748B');
    expect(table.getTemplateColor(template)).toBeUndefined();
    expect(
      table.getTemplateColor({ ...template, filter: { ...filter, items: [condition, ...template.filter.items] } }),
    ).toBeUndefined();
  });

  it('retains selection across pages but clears it on a search, a filter, a template and empty results', async () => {
    const { table, resource, refresh } = fixture();
    refresh.mockRestore();
    vi.spyOn(resource, 'runAction').mockResolvedValue({ data: [{ id: 'visible' }] });
    await resource.refresh();
    const selection = [{ id: 'selected' }];
    resource.setSelectedRows(selection);
    resource.setPage(2);
    await resource.refresh();
    expect(resource.getSelectedRows()).toEqual(selection);

    resource.addRequestParameter('searchTerm', 'Инвойс');
    await resource.refreshSearch();
    expect(resource.getSelectedRows()).toEqual([]);
    resource.setSelectedRows(selection);
    resource.addFilterGroup('user', { first: { $eq: 'filtered' } });
    await resource.refresh();
    expect(resource.getSelectedRows()).toEqual([]);
    resource.setSelectedRows(selection);
    await table.applyTableTemplate(template);
    expect(resource.getSelectedRows()).toEqual([]);
    resource.setSelectedRows(selection);
    await table.applyTableTemplate({ ...template, id: 'other', name: 'Другой шаблон' });
    expect(resource.getSelectedRows()).toEqual([]);
    resource.setSelectedRows(selection);
    resource.clearRows();
    expect(resource.getSelectedRows()).toEqual([]);
  });

  it('loads grouped processes once with the final initial filters and still allows later refreshes', async () => {
    const { resource, refresh } = fixture();
    refresh.mockRestore();
    resource.addRequestParameter('workspaceGroupByRun', true);
    const run = vi.spyOn(resource, 'runAction').mockResolvedValue({ data: [{ id: '1:2' }] });
    const automatic = resource.refresh();
    await Promise.resolve();
    resource.addFilterGroup('scope', { status: 'queue' });
    await Promise.all([automatic, resource.refresh()]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][1].params.filter).toContain('queue');
    expect(resource.getData()).toEqual([{ id: '1:2' }]);
    await resource.refresh();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('ignores a stale list response after a newer search has populated the same table', async () => {
    const { resource, refresh } = fixture();
    refresh.mockRestore();
    const run = vi.spyOn(resource, 'runAction');
    let finishList: (rows: { data: { id: string }[] }) => void = () => undefined;
    run.mockReturnValueOnce(
      new Promise((resolve) => {
        finishList = resolve;
      }),
    );
    run.mockResolvedValueOnce({ data: [{ id: 'search' }], meta: { count: 1, page: 1 } });
    const list = resource.refresh();
    await Promise.resolve();
    expect(resource.loading).toBe(true);
    resource.setRefreshAction('searchCurrentCollection');
    resource.addRequestParameter('searchTerm', 'Инвойс');
    await resource.refreshSearch();
    expect(run).toHaveBeenLastCalledWith(
      'searchCurrentCollection',
      expect.objectContaining({
        params: expect.objectContaining({ searchTerm: 'Инвойс' }),
      }),
    );
    expect(resource.loading).toBe(false);
    finishList({ data: [{ id: 'obsolete' }] });
    await list;
    expect(resource.getData()).toEqual([{ id: 'search' }]);
    expect(resource.getMeta('count')).toBe(1);
  });

  it.each([true, false])('applies operators without a stored value (native filter button=%s)', async (withFilter) => {
    const { table, filter, resource } = fixture(withFilter);
    const saved: FilterTemplate = {
      ...template,
      filter: { logic: '$and', items: [{ path: 'first', operator: '$isTruly', noValue: true }] },
    };
    await table.applyTableTemplate(saved);
    if (withFilter) expect(filter.props.filterValue.items[0]).toMatchObject({ noValue: true, value: true });
    else expect(resource.getFilter()).toEqual({ $and: [{ $and: [{ first: { $isTruly: true } }] }] });
    expect(saved.filter.items[0]).not.toHaveProperty('value');
  });
  it.each([true, false])(
    'uses one filter trigger and an inline panel without changing the schema (native=%s)',
    (configured) => {
      const { table, filter } = fixture(configured);
      const action = new SavedFilterActionModel({
        uid: 'action',
        use: 'FilterActionModel',
        flowEngine: filter.flowEngine,
        props: { position: 'left' },
      });
      setFilterAction(table, action, configured);
      Reflect.set(table, 'columns', { value: table.getColumns() });
      const before = table.serialize();
      const rendered = elements(table.renderComponent());
      const spaces = rendered.filter((element) => element.type === Space);
      const left = elements(spaces[0].props.children);
      expect(left.filter((element) => element.type === ColumnSettingsButton)).toHaveLength(0);
      expect(left.filter((element) => element.type === TableTemplatesButton)).toHaveLength(configured ? 0 : 1);
      if (configured) {
        const view = render(action.render());
        expect(view.getByRole('button', { name: 'Фильтр' })).toHaveAttribute('aria-expanded', 'false');
        view.unmount();
      }
      expect(rendered.filter((element) => element.type === FilterTemplatesToolbar)).toHaveLength(1);
      expect(table.serialize()).toEqual(before);
      table.context.defineProperty('flowSettingsEnabled', { value: true });
      action.context.defineProperty('flowSettingsEnabled', { value: true });
      const native = vi
        .spyOn(FilterActionModel.prototype, 'render')
        .mockReturnValueOnce(<span>Настройка фильтра</span>);
      expect(render(action.render()).getByText('Настройка фильтра')).toBeInTheDocument();
      native.mockRestore();
      expect(elements(table.renderComponent()).some((element) => element.type === FilterTemplatesToolbar)).toBe(false);
    },
  );

  it.each([true, false])(
    'previews and cancels without changing committed filters, layout or search (native=%s)',
    async (configured) => {
      const { table, resource, refresh, request } = fixture(configured);
      const preview = vi.spyOn(resource, 'refreshSearch').mockResolvedValue(undefined);
      resource.addRequestParameter('searchTerm', 'Инвойс');
      resource.addFilterGroup('scope', { tenantId: { $eq: 7 } });
      resource.setPage(3);
      await table.previewTemplateFilter(template.filter);
      expect(resource.getPage()).toBe(1);
      expect(resource.getFilter()).toEqual({
        $and: [{ tenantId: { $eq: 7 } }, { $and: [{ first: { $eq: 'test' } }] }],
      });
      expect(table.getAppliedFilter()).toEqual(emptyFilter());
      await table.previewTemplateFilter();
      expect(resource.getPage()).toBe(3);
      expect(resource.getFilter()).toEqual({ $and: [{ tenantId: { $eq: 7 } }] });
      expect(preview).toHaveBeenCalledTimes(2);
      await table.applyTemplateFilter(template.filter);
      await table.previewTemplateFilter();
      expect(table.getAppliedFilter()).toEqual(template.filter);
      expect(resource.getRequestParameter('searchTerm')).toBe('Инвойс');
      expect(refresh).toHaveBeenCalledOnce();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('restores the committed filter after a failed apply and saves only the requested draft', async () => {
    const { table, resource, refresh } = fixture();
    await table.applyTemplateFilter(template.filter);
    refresh.mockRejectedValueOnce(new Error('offline'));
    await expect(table.applyTemplateFilter(emptyFilter())).rejects.toThrow('offline');
    expect(resource.getFilter()).toEqual({ $and: [{ $and: [{ first: { $eq: 'test' } }] }] });
    expect((await table.captureTemplateSnapshot(emptyFilter())).filter).toEqual(emptyFilter());
    expect(table.getAppliedFilter()).toEqual(template.filter);
  });

  it('captures the current filter, selected/hidden columns, order and effective widths', async () => {
    const { table, filter } = fixture();
    filter.setProps('filterValue', template.filter);
    const snapshot = await table.captureTemplateSnapshot();
    expect(snapshot).toEqual({
      filter: template.filter,
      columnSettings: {
        version: 1,
        columnOrder: ['second', 'first'],
        hiddenColumnUids: ['first'],
        columnWidths: { second: 330, first: 120 },
      },
    });
    expect(snapshot.filter).not.toBe(template.filter);
  });

  it('prepares columns before loading rows and persists only after a successful refresh', async () => {
    const { table, filter, resource, request, refresh } = fixture();
    const restore = vi.spyOn(table.personalization, 'restore');
    expect(await table.applyTableTemplate(template)).toBe(true);
    expect(restore).toHaveBeenCalledWith(template.columnSettings, expect.any(Function));
    expect(restore.mock.invocationCallOrder[0]).toBeLessThan(refresh.mock.invocationCallOrder[0]);
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'tablePersonalizations:restore' }));
    expect(request.mock.invocationCallOrder.at(-1)).toBeGreaterThan(refresh.mock.invocationCallOrder[0]);
    expect(resource.getFilter()).toEqual({ $and: [{ $and: [{ first: { $eq: 'test' } }] }] });
    expect(filter.props.filterValue).toEqual(template.filter);
    filter.props.filterValue.items[0].value = 'edited';
    expect(template.filter.items[0]).toMatchObject({ value: 'test' });
  });

  it('loads the search and filters without changing columns in the permit workspace', async () => {
    const { table, resource, refresh } = fixture();
    table.context.defineMethod('isFilterOnlyTableTemplateHost', () => true);
    const restore = vi.spyOn(table.personalization, 'restore');
    const reset = vi.spyOn(table.personalization, 'reset');
    resource.addFilterGroup('permitCategory', { category: { $eq: 'ordinary' } });

    await expect(table.applyTableTemplate(template)).resolves.toBe(true);
    expect(resource.getFilter()).toEqual({
      $and: [{ category: { $eq: 'ordinary' } }, { $and: [{ first: { $eq: 'test' } }] }],
    });
    await expect(table.applyTableTemplate()).resolves.toBe(true);
    expect(resource.getFilter()).toEqual({ $and: [{ category: { $eq: 'ordinary' } }] });
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(restore).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it('surfaces a failed table refresh before reporting a template as applied', async () => {
    const { table, refresh } = fixture();
    refresh.mockRejectedValueOnce(new Error('offline'));
    await expect(table.applyTableTemplate(template)).rejects.toThrow('offline');
  });

  it.each([true, false])(
    'keeps the previous layout, filter, search and page if the query fails (reset=%s)',
    async (reset) => {
      const { table, filter, resource, request, data, refresh } = fixture();
      let search = 'Прежний поиск';
      Object.assign(filter, {
        getTemplateSearch: () => search,
        prepareTemplateSearch: (value: string) => {
          search = value;
        },
      });
      await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
      await table.applyTemplateFilter(template.filter);
      resource.setPage(3);
      const previous = JSON.parse(JSON.stringify(data.settings));
      request.mockClear();
      refresh.mockRejectedValueOnce(new Error('offline'));
      await expect(
        table.applyTableTemplate(reset ? undefined : { ...template, filter: emptyFilter(), searchTerm: 'Другой' }),
      ).rejects.toThrow('offline');
      expect(request).not.toHaveBeenCalled();
      expect(table.personalization.state.data?.settings).toEqual(previous);
      expect(search).toBe('Прежний поиск');
      expect(table.getAppliedFilter()).toEqual(template.filter);
      expect(resource.getPage()).toBe(3);
      expect(resource.getFilter()).toEqual({ $and: [{ $and: [{ first: { $eq: 'test' } }] }] });
    },
  );

  it('restores the original page and rows if the layout could not be saved after loading rows', async () => {
    const { table, resource, request, refresh } = fixture();
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    refresh.mockRestore();
    vi.spyOn(resource, 'runAction')
      .mockResolvedValueOnce({ data: [{ id: 'original' }], meta: { page: 3, count: 40 } })
      .mockResolvedValueOnce({ data: [{ id: 'new' }], meta: { page: 1, count: 1 } });
    await resource.refresh();
    request.mockRejectedValueOnce(new Error('offline'));
    await expect(table.applyTableTemplate(template)).rejects.toThrow('Не удалось');
    expect(resource.getData()).toEqual([{ id: 'original' }]);
    expect(resource.getPage()).toBe(3);
    expect(resource.getMeta('count')).toBe(40);
    expect(resource.getFilter()).toBeUndefined();
  });

  it.each([false, true])('discards preview rows even when the next request fails (cancelling=%s)', async (cancel) => {
    const { table, resource, refresh } = fixture();
    refresh.mockRestore();
    const workspace = {
      trips: [{ number: 7, runIds: ['10', '11'] }],
      runTotals: { '10': 1, '11': 1 },
      shipmentRuns: { '100': [{ id: '10' }, { id: '11' }] },
    };
    vi.spyOn(resource, 'runAction')
      .mockResolvedValueOnce({ data: [{ id: '10:100' }, { id: '11:100' }], meta: { page: 3, count: 40, workspace } })
      .mockResolvedValueOnce({ data: [{ id: 'preview' }], meta: { page: 1, count: 1, workspace: { trips: [] } } })
      .mockRejectedValueOnce(new Error('offline'));
    await resource.refresh();
    await table.previewTemplateFilter(template.filter);
    expect(resource.getData()).toEqual([{ id: 'preview' }]);
    await expect(table.previewTemplateFilter(cancel ? undefined : emptyFilter())).rejects.toThrow('offline');
    expect(table.getAppliedFilter()).toEqual(emptyFilter());
    expect(resource.getFilter()).toBeUndefined();
    expect(resource.getData()).toEqual([{ id: '10:100' }, { id: '11:100' }]);
    expect(resource.getMeta('workspace')).toEqual(workspace);
    expect(resource.getPage()).toBe(3);
    expect(resource.getMeta('count')).toBe(40);
  });

  it.each([
    ['searchTerm', 'Новый поиск'],
    ['workspaceTripOrder', 'oldest'],
  ])('does not restore stale rows after changing %s when cancelling a preview offline', async (key, value) => {
    const { table, resource, refresh } = fixture();
    refresh.mockRestore();
    vi.spyOn(resource, 'runAction')
      .mockResolvedValueOnce({ data: [{ id: 'first' }] })
      .mockResolvedValueOnce({ data: [{ id: 'preview' }], meta: { workspace: { trips: [] } } })
      .mockRejectedValueOnce(new Error('offline'));
    await resource.refresh();
    await table.previewTemplateFilter(template.filter);
    resource.addRequestParameter(key, value);
    await expect(table.previewTemplateFilter()).rejects.toThrow('offline');
    expect(resource.getData()).toEqual([]);
    expect(resource.getMeta('count')).toBe(0);
    expect(resource.getMeta('workspace')).toBeUndefined();
  });

  it('never restores rows from a previous user if preview cancellation fails', async () => {
    const { table, resource, refresh } = fixture();
    refresh.mockRestore();
    const owner = vi.spyOn(table, 'getPersonalizationOwner').mockReturnValue('first');
    let rejectCancellation: (error: Error) => void = () => {
      throw new Error('Cancellation not started');
    };
    vi.spyOn(resource, 'runAction')
      .mockResolvedValueOnce({ data: [{ id: 'original' }], meta: { page: 3 } })
      .mockResolvedValueOnce({ data: [{ id: 'preview' }], meta: { page: 1 } })
      .mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          rejectCancellation = reject;
        }),
      );
    await resource.refresh();
    await table.previewTemplateFilter(template.filter);
    const cancellation = table.previewTemplateFilter();
    await Promise.resolve();
    owner.mockReturnValue('second');
    resource.setData([{ id: 'second' }]).setPage(1);
    rejectCancellation(new Error('offline'));
    await expect(cancellation).rejects.toThrow('offline');
    expect(resource.getData()).toEqual([{ id: 'second' }]);
    expect(resource.getPage()).toBe(1);
  });

  it('a stale preview cannot replace the results of a newer filter', async () => {
    const { table, resource, refresh } = fixture();
    refresh.mockRestore();
    let complete: (result: { data: { id: string }[] }) => void = () => {
      throw new Error('Preview request has not started');
    };
    vi.spyOn(resource, 'runAction')
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      )
      .mockResolvedValueOnce({ data: [{ id: 'new' }] });
    const old = table.previewTemplateFilter(template.filter);
    await Promise.resolve();
    await table.applyTemplateFilter(emptyFilter());
    complete({ data: [{ id: 'stale' }] });
    await old;
    expect(resource.getData()).toEqual([{ id: 'new' }]);
    expect(table.getAppliedFilter()).toEqual(emptyFilter());
  });

  it('filters disallowed templates from the list and blocks applying them before changing the layout', async () => {
    const { table, request, filter, refresh } = fixture();
    filter.setProps('filterableFieldNames', ['other']);
    const layoutOnly = { ...template, id: 'layout', filter: emptyFilter() };
    request.mockResolvedValueOnce({ data: { data: { templates: [template, layoutOnly], schemaSignature: 'abc' } } });
    await table.templates.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    expect(table.templates.state.data?.templates).toEqual([layoutOnly]);
    await expect(table.applyTableTemplate(template)).rejects.toThrow('недоступно');
    await expect(table.previewTemplateFilter(template.filter)).rejects.toThrow('недоступно');
    expect(request).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('respects the configured filter button and opens the panel through its click event', async () => {
    const { table, filter, request } = fixture();
    const action = new SavedFilterActionModel({
      uid: 'action',
      use: 'FilterActionModel',
      flowEngine: filter.flowEngine,
      props: { position: 'left', title: 'Условия отбора', type: 'primary' },
    });
    setFilterAction(table, action);
    request.mockResolvedValueOnce({ data: { data: { templates: [], schemaSignature: 'abc' } } });
    const click = vi.fn();
    action.registerFlow({ key: 'listenerClick', on: 'click', steps: { observe: { handler: click } } });
    const view = render(action.render());
    const button = view.getByRole('button', { name: 'Условия отбора' });
    expect(button).toHaveClass('ant-btn-primary');
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'true'));
    expect(click).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
    expect(action.props.open).toBe(false);
  });

  it('runs configured filter events once with the committed values and no duplicate refresh', async () => {
    const { table, filter, refresh } = fixture();
    const action = new SavedFilterActionModel({
      uid: 'action',
      use: 'FilterActionModel',
      flowEngine: filter.flowEngine,
      props: { position: 'left' },
    });
    setFilterAction(table, action);
    const record = vi.fn();
    for (const event of ['submit', 'reset']) {
      action.registerFlow({
        key: 'listener' + event,
        on: event,
        steps: {
          observe: {
            handler() {
              record(event, action.props.filterValue);
            },
          },
        },
      });
    }
    await table.applyTableTemplate(template);
    await table.applyTableTemplate();
    expect(record.mock.calls).toEqual([
      ['submit', template.filter],
      ['reset', emptyFilter()],
    ]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('recovers a failed initial column load on the next template application', async () => {
    const { table, request, data } = fixture();
    request.mockRejectedValueOnce(new Error('offline'));
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    expect(table.personalization.state.data).toBeNull();
    request.mockResolvedValue({ data: { data } });
    await expect(table.applyTableTemplate(template)).resolves.toBe(true);
    expect(table.personalization.state.error).toBe('');
  });

  it('clears the filter and restores the shared layout for no template', async () => {
    const { table, filter } = fixture();
    const reset = vi.spyOn(table.personalization, 'reset');
    await table.applyTableTemplate();
    expect(reset).toHaveBeenCalledOnce();
    expect(filter.props.filterValue).toEqual(emptyFilter());
  });

  it('does not change the filter when restoring columns fails', async () => {
    const { table, filter, refresh } = fixture();
    vi.spyOn(table.personalization, 'restore').mockResolvedValue(false);
    await expect(table.applyTableTemplate(template)).rejects.toThrow('Не удалось');
    expect(filter.props.filterValue).not.toEqual(template.filter);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('captures the search text and prepares it before refreshing the restored view', async () => {
    const { table, filter, refresh } = fixture();
    const prepareTemplateSearch = vi.fn().mockReturnValue(true);
    Object.assign(filter, { prepareTemplateSearch, getTemplateSearch: () => 'Инвойс 42' });
    expect(await table.captureTemplateSnapshot()).toMatchObject({ searchTerm: 'Инвойс 42' });
    await table.applyTableTemplate({ ...template, searchTerm: 'Поставка 7' });
    expect(prepareTemplateSearch).toHaveBeenLastCalledWith('Поставка 7');
    expect(prepareTemplateSearch.mock.invocationCallOrder[0]).toBeLessThan(refresh.mock.invocationCallOrder[0]);
    await table.applyTableTemplate();
    expect(prepareTemplateSearch).toHaveBeenLastCalledWith('');
  });

  it('detects changes to the restored widths and search even when the conditions have not changed', async () => {
    const { table, filter, request, data } = fixture();
    let search = '';
    Object.assign(filter, {
      getTemplateSearch: () => search,
      prepareTemplateSearch: (value: string) => {
        search = value;
      },
    });
    const view = { ...template, searchTerm: 'Инвойс' };
    await table.applyTableTemplate(view);
    expect(table.hasTemplateViewChanges(view)).toBe(false);
    search = 'ДТ';
    expect(table.hasTemplateViewChanges(view)).toBe(true);
    search = 'Инвойс';
    request.mockResolvedValueOnce({
      data: { data: { ...data, settings: { ...data.settings, columnWidths: { second: 290 } } } },
    });
    expect(await table.personalization.changeWidth('second', 290)).toBe(true);
    expect(table.hasTemplateViewChanges(view)).toBe(true);
  });

  it('supports a table without a filter button while preserving unrelated filter groups', async () => {
    const { table, resource, refresh } = fixture(false);
    resource.addFilterGroup('dataScope', { tenantId: { $eq: 7 } });
    await table.applyTableTemplate(template);
    expect(resource.getFilter()).toEqual({ $and: [{ tenantId: { $eq: 7 } }, { $and: [{ first: { $eq: 'test' } }] }] });
    await table.applyTableTemplate();
    expect(resource.getFilter()).toEqual({ $and: [{ tenantId: { $eq: 7 } }] });
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
