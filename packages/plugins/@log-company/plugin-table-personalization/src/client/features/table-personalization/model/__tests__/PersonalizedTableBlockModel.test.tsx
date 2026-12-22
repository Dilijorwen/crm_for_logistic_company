/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { fireEvent, render as renderView, waitFor } from '@testing-library/react';
import { Space, Table } from 'antd';
import { FlowEngine, FlowModel, FlowModelRenderer, MultiRecordResource } from '@nocobase/flow-engine';
import { autorun } from '@formily/reactive';
import { ActionModel, FilterActionModel, TableBlockModel, TableColumnModel } from '@nocobase/client';
import { describe, expect, it, vi } from 'vitest';
import type { TablePersonalization } from '../../../../../shared/contracts';
import { PersonalizedTableBlockModel } from '../PersonalizedTableBlockModel';
import { ColumnSettingsButton } from '../../ui/ColumnSettingsButton';

function elements(node: React.ReactNode): React.ReactElement<{ children?: React.ReactNode; model?: FlowModel }>[] {
  return React.Children.toArray(node).flatMap((child) =>
    React.isValidElement<{ children?: React.ReactNode; model?: FlowModel }>(child)
      ? [child, ...elements(child.props.children)]
      : [],
  );
}

function fixture() {
  const engine = new FlowEngine();
  let isDesigner = false;
  const data: TablePersonalization = {
    schemaSignature: 'a'.repeat(64),
    columns: ['first', 'second'].map((uid) => ({
      uid,
      title: 'Одинаковое название',
      fieldPath: 'title',
      fixed: 'normal',
    })),
    settings: { version: 1, columnOrder: ['second', 'first'], hiddenColumnUids: ['first'] },
  };
  const request = vi.fn().mockResolvedValue({ data: { data } });
  engine.context.defineProperty('api', { value: { request, auth: { role: 'root' } } });
  engine.context.defineProperty('user', { value: { id: 'user' } });
  engine.context.defineProperty('acl', { value: { data: {} } });
  engine.context.defineProperty('flowSettingsEnabled', { get: () => isDesigner, cache: false });
  const table = new PersonalizedTableBlockModel({ uid: 'table', use: 'TableBlockModel', flowEngine: engine });
  const render = vi.fn(() => 'existing clickable renderer');
  const onCell = vi.fn(() => ({ onClick: vi.fn() }));
  const columns = ['first', 'second'].map((uid, index) => {
    const column = new TableColumnModel({
      uid,
      use: 'TableColumnModel',
      sortIndex: index,
      flowEngine: engine,
      props: { width: 120, title: 'Одинаковое название' },
    });
    vi.spyOn(column, 'getColumnProps').mockImplementation(() => ({
      key: uid,
      width: 120,
      dataIndex: 'title',
      render,
      onCell,
      hidden: Boolean(column.hidden || column.forbidden),
    }));
    return column;
  });
  table.subModels.columns = columns;
  table.subModels.actions = [
    new ActionModel({
      uid: 'search',
      use: 'CollectionSearchActionModel',
      flowEngine: engine,
      stepParams: { collectionSearchSettings: { fields: { fieldNames: ['title', 'code'] } } },
    }),
  ];
  return {
    table,
    columns,
    data,
    request,
    render,
    onCell,
    setDesigner: (value: boolean) => {
      isDesigner = value;
    },
  };
}

describe('FlowEngine table personalization integration', () => {
  it('перемещает и скрывает колонку карго без запроса поля у коллекции процессов', async () => {
    const { table, data, request } = fixture();
    const cargo = {
      uid: 'workspace-cargo',
      title: 'Карго',
      fieldPath: 'workspace-cargo',
      fixed: 'normal',
      source: 'projection',
    } as const;
    data.columns.push(cargo);
    data.settings = { version: 1, hiddenColumnUids: [], columnOrder: ['second', cargo.uid, 'first'] };
    const controller = table.personalization;
    await controller.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    expect(table.getPersonalizableColumns()).toContainEqual(cargo);
    expect(table.getColumns().map((column) => column.key)).toEqual(['second', cargo.uid, 'first', 'empty']);
    expect(table.getColumns()[1]).not.toHaveProperty('dataIndex');
    const settings = { ...data.settings, hiddenColumnUids: [cargo.uid] };
    request.mockResolvedValueOnce({ data: { data: { ...data, settings } } });
    expect(await controller.save(settings)).toBe(true);
    expect(table.getColumns().map((column) => column.key)).not.toContain(cargo.uid);
  });

  it('resizes a projected header with the native keyboard controls and restores it in designer mode', async () => {
    const { table, data, request, setDesigner } = fixture();
    data.resizableColumnUids = ['workspace-vehicle'];
    data.settings = { version: 1, hiddenColumnUids: [], columnOrder: [], columnWidths: { 'workspace-vehicle': 185 } };
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    const header = () => table.getProjectedHeader('workspace-vehicle', 'ТС', 192, 'ТС');
    expect(header().width).toBe(185);
    const view = renderView(<>{header().title}</>);
    const handle = view.getByRole('separator');
    const changed = { ...data, settings: { ...data.settings, columnWidths: { 'workspace-vehicle': 235 } } };
    request.mockResolvedValueOnce({ data: { data: changed } });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    await waitFor(() => expect(header().width).toBe(235));
    expect(request.mock.calls.at(-1)?.[0].data).toMatchObject({ columnUid: 'workspace-vehicle', width: 235 });
    setDesigner(true);
    expect(header()).toEqual({ title: 'ТС', width: 192 });
  });

  it('captures the persisted column layout after a failed width change', async () => {
    const { table, data, request } = fixture();
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    request.mockRejectedValueOnce(new Error('offline'));
    expect(await table.personalization.changeWidth('second', 240)).toBe(false);
    expect(await table.captureColumnSettings()).toMatchObject({
      ...data.settings,
      columnWidths: { first: 120, second: 120 },
    });
  });

  it.each([false, true])(
    'keeps the existing toolbar actions without a separate columns button (filter=%s)',
    (withFilter) => {
      const { table } = fixture();
      table.context.defineProperty('themeToken', { value: { margin: 16, marginXXS: 4, controlHeight: 32 } });
      table.context.defineProperty('resource', { value: new MultiRecordResource(table.context) });
      Reflect.set(table, 'columns', { value: table.getColumns() });
      if (withFilter) {
        table.subModels.actions.push(
          new FilterActionModel({
            uid: 'filter',
            use: 'FilterActionModel',
            flowEngine: table.flowEngine,
            props: { position: 'left' },
          }),
        );
      }
      const before = table.serialize();
      const spaces = elements(table.renderComponent()).filter((element) => element.type === Space);
      expect(spaces).toHaveLength(2);
      const left = elements(spaces[0].props.children);
      expect(left.some((element) => element.type === ColumnSettingsButton)).toBe(false);
      if (withFilter) {
        expect(left[0].type).toBe(FlowModelRenderer);
        expect(left[0].props.model?.uid).toBe('filter');
      }
      const right = elements(spaces[1].props.children);
      expect(right.some((element) => element.type === ColumnSettingsButton)).toBe(false);
      expect(right.find((element) => element.type === FlowModelRenderer)?.props.model?.uid).toBe('search');
      expect(table.serialize()).toEqual(before);
    },
  );

  it('retains the native designer toolbar and the loading placeholder', () => {
    const { table, setDesigner } = fixture();
    const nativeRender = vi.spyOn(TableBlockModel.prototype, 'renderComponent');
    try {
      expect(table.renderComponent()).toBe(nativeRender.mock.results.at(-1)?.value);
      table.context.defineProperty('themeToken', { value: { margin: 16, marginXXS: 4, controlHeight: 32 } });
      table.context.defineProperty('resource', { value: new MultiRecordResource(table.context) });
      Reflect.set(table, 'columns', { value: table.getColumns() });
      setDesigner(true);
      const rendered = table.renderComponent();
      expect(rendered).toBe(nativeRender.mock.results.at(-1)?.value);
      expect(elements(rendered).some((element) => element.type === ColumnSettingsButton)).toBe(false);
    } finally {
      nativeRender.mockRestore();
    }
  });

  it('reacts to preferences loaded after the first column projection and to reset', async () => {
    const { table, data, request } = fixture();
    const before = table.serialize();
    const projections: unknown[][] = [];
    const dispose = autorun(() => {
      projections.push(table.getColumns().map((column) => column.key));
    });
    try {
      expect(projections.at(-1)).toEqual(['first', 'second', 'empty']);
      await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
      expect(projections.at(-1)).toEqual(['second', 'empty']);
      request.mockResolvedValueOnce({ data: { data: { ...data, settings: null } } });
      await table.personalization.reset();
      expect(projections.at(-1)).toEqual(['first', 'second', 'empty']);
      expect(table.serialize()).toEqual(before);
    } finally {
      dispose();
    }
  });

  it('restores the current editor layout and native props after reset and repeated reset', async () => {
    const { table, columns, data, request, render, onCell, setDesigner } = fixture();
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    columns[0].sortIndex = 20;
    columns[1].sortIndex = 10;
    vi.mocked(columns[0].getColumnProps).mockReturnValue({ key: 'shared-first', width: 240, render, onCell });
    vi.mocked(columns[1].getColumnProps).mockReturnValue({ key: 'shared-second', width: 180, render, onCell });
    setDesigner(true);
    const shared = table.getColumns().filter((column) => column.key !== 'addColumn');
    setDesigner(false);
    const before = table.serialize();
    for (let attempt = 0; attempt < 2; attempt++) {
      request.mockResolvedValueOnce({ data: { data: { ...data, settings: null } } });
      expect(await table.personalization.reset()).toBe(true);
      expect(table.getColumns().map(({ onHeaderCell, ...props }) => props)).toEqual(shared);
      expect(table.getColumns().map((column) => column.key)).toEqual(['shared-second', 'shared-first', 'empty']);
      expect(table.serialize()).toEqual(before);
    }
  });

  it('moves a field by its header on the first visit and preserves native clicks and the saved schema', async () => {
    const { table, columns, data, request } = fixture();
    table.context.defineProperty('themeToken', { value: { colorPrimary: '#1677ff' } });
    const onClick = vi.fn();
    for (const column of columns) {
      vi.mocked(column.getColumnProps).mockReturnValue({
        key: column.uid,
        title: column.uid,
        onHeaderCell: () => ({ onClick }),
      });
    }
    data.settings = null;
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    const before = table.serialize();
    const { container } = renderView(<Table columns={table.getColumns()} pagination={false} />);
    const [first, second, empty] = container.querySelectorAll('th');
    expect(first.draggable).toBe(true);
    expect(second.draggable).toBe(true);
    expect(empty.draggable).toBe(false);
    fireEvent.click(first);
    expect(onClick).toHaveBeenCalledOnce();
    const settings = { version: 1, columnOrder: ['second', 'first'], hiddenColumnUids: [] };
    request.mockResolvedValueOnce({ data: { data: { ...data, settings } } });
    const drag = { dataTransfer: { setData: vi.fn() } };
    fireEvent.dragStart(first, drag);
    fireEvent.dragOver(second, drag);
    expect(second.style.boxShadow).toContain('-3px');
    fireEvent.drop(second, drag);
    expect(second.style.boxShadow).toBe('');
    await waitFor(() => expect(table.getColumns().map((column) => column.key)).toEqual(['second', 'first', 'empty']));
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: 'tablePersonalizations:save',
        data: { identity: table.getPersonalizationIdentity(), settings, schemaSignature: data.schemaSignature },
      }),
    );
    expect(table.serialize()).toEqual(before);
  });

  it('keeps the active Ant Design sorter when the first drag creates personal settings', async () => {
    const { table, columns, data, request } = fixture();
    table.context.defineProperty('themeToken', { value: { colorPrimary: '#1677ff' } });
    for (const column of columns) {
      vi.mocked(column.getColumnProps).mockReturnValue({
        title: column.uid,
        dataIndex: `field_${column.uid}`,
        sorter: true,
      });
    }
    data.settings = null;
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    const view = renderView(<Table columns={table.getColumns()} pagination={false} />);
    const [first, second] = view.container.querySelectorAll('th');
    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-sort', 'ascending');
    const settings = { version: 1, columnOrder: ['second', 'first'], hiddenColumnUids: [] };
    request.mockResolvedValueOnce({ data: { data: { ...data, settings } } });
    const drag = { dataTransfer: { setData: vi.fn() } };
    fireEvent.dragStart(first, drag);
    fireEvent.dragOver(second, drag);
    fireEvent.drop(second, drag);
    await waitFor(() => expect(table.personalization.state.data?.settings).toEqual(settings));
    view.rerender(<Table columns={table.getColumns()} pagination={false} />);
    const moved = view.container.querySelectorAll('th')[1];
    expect(moved).toHaveTextContent('first');
    expect(moved).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(moved);
    expect(moved).toHaveAttribute('aria-sort', 'descending');
  });

  it('finishes a drag across a width response and saves only the new order and visibility', async () => {
    const { table, data, request } = fixture();
    table.context.defineProperty('themeToken', { value: { colorPrimary: '#1677ff' } });
    data.settings = null;
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    let finishWidth!: (response: { data: { data: TablePersonalization } }) => void;
    const pending = new Promise((resolve) => {
      finishWidth = resolve;
    });
    request.mockReturnValueOnce(pending);
    const width = table.personalization.changeWidth('first', 255);
    await Promise.resolve();
    const view = renderView(<Table columns={table.getColumns()} pagination={false} />);
    const first = view.container.querySelectorAll('th')[0];
    const drag = { dataTransfer: { setData: vi.fn() } };
    fireEvent.dragStart(first, drag);
    expect(drag.dataTransfer.setData).toHaveBeenCalledOnce();
    const settings = {
      version: 1 as const,
      columnOrder: ['first', 'second'],
      hiddenColumnUids: [],
      columnWidths: { first: 255 },
    };
    finishWidth({ data: { data: { ...data, settings } } });
    expect(await width).toBe(true);
    view.rerender(<Table columns={table.getColumns()} pagination={false} />);
    const target = view.container.querySelectorAll('th')[1];
    const saved = { ...settings, columnOrder: ['second', 'first'] };
    request.mockResolvedValueOnce({ data: { data: { ...data, settings: saved } } });
    fireEvent.dragOver(target, drag);
    fireEvent.drop(target, drag);
    await waitFor(() => expect(table.personalization.state.data?.settings).toEqual(saved));
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        url: 'tablePersonalizations:save',
        data: {
          identity: table.getPersonalizationIdentity(),
          schemaSignature: data.schemaSignature,
          settings: { version: 1, columnOrder: ['second', 'first'], hiddenColumnUids: [] },
        },
      }),
    );
    expect(table.personalization.getWidth('first', 120)).toBe(255);
  });

  it.each(['restore', 'restart'])('rejects a stale header drag after %s with identical columns', async (operation) => {
    const { table, data, request } = fixture();
    const settings = { version: 1 as const, columnOrder: ['first', 'second'], hiddenColumnUids: [] };
    data.settings = settings;
    const controller = table.personalization;
    await controller.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    const view = renderView(<Table columns={table.getColumns()} pagination={false} />);
    const drag = { dataTransfer: { setData: vi.fn() } };
    fireEvent.dragStart(view.container.querySelectorAll('th')[0], drag);
    expect(drag.dataTransfer.setData).toHaveBeenCalledOnce();
    if (operation === 'restore') {
      expect(await controller.restore(settings)).toBe(true);
    } else {
      controller.stop();
      await controller.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    }
    view.rerender(<Table columns={table.getColumns()} pagination={false} />);
    fireEvent.drop(view.container.querySelectorAll('th')[1], drag);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('ignores a drop over a fixed group or after switching views', async () => {
    const { table, columns, data, request } = fixture();
    data.settings = null;
    columns[1].setProps('fixed', 'right');
    vi.mocked(columns[1].getColumnProps).mockReturnValue({ key: 'second', fixed: 'right' });
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    const { container } = renderView(<Table columns={table.getColumns()} pagination={false} />);
    const [first, empty, second] = container.querySelectorAll('th');
    expect(empty.draggable).toBe(false);
    const drag = { dataTransfer: { setData: vi.fn() } };
    fireEvent.dragStart(first, drag);
    fireEvent.drop(second, drag);
    fireEvent.dragEnd(first, drag);
    expect(request).toHaveBeenCalledOnce();
    columns[1].setProps('fixed', undefined);
    vi.mocked(columns[1].getColumnProps).mockReturnValue({ key: 'second' });
    const current = renderView(<Table columns={table.getColumns()} pagination={false} />);
    const [from, to] = current.container.querySelectorAll('th');
    fireEvent.dragStart(from, drag);
    request.mockResolvedValueOnce({ data: { data: { ...data } } });
    await table.personalization.reload();
    fireEvent.drop(to, drag);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('changes only the rendered projection and preserves click handlers, search action and serialized schema', async () => {
    const { table, columns, render, onCell } = fixture();
    const before = table.serialize();
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    const projected = table.getColumns();
    expect(projected.map((column) => column.key)).toEqual(['second', 'empty']);
    expect(projected[0].render).toBe(render);
    expect(projected[0].onCell).toBe(onCell);
    expect(columns[0].hidden).toBe(false);
    expect(table.subModels.actions[0].uid).toBe('search');
    expect(table.serialize()).toEqual(before);
    expect(columns.map((column) => column.sortIndex)).toEqual([0, 1]);
  });

  it('delegates designer columns to the original implementation', async () => {
    const { table, setDesigner } = fixture();
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    setDesigner(true);
    expect(table.getColumns()).toHaveLength(4);
    expect(table.getColumns().some((column) => column.key === 'addColumn')).toBe(true);
  });

  it('does not restore a forbidden column or offer it in the settings dialog', async () => {
    const { table, columns } = fixture();
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    Reflect.set(columns[1], 'forbidden', true);
    expect(table.getColumns().find((column) => column.key === 'second')?.hidden).toBe(true);
    expect(table.getPersonalizableColumns().map((column) => column.uid)).toEqual(['first']);
  });

  it('distinguishes template placements while retaining the target table UID', () => {
    const { table } = fixture();
    const outer = new FlowModel({ uid: 'outer-reference', use: 'ReferenceBlockModel', flowEngine: table.flowEngine });
    const inner = new FlowModel({ uid: 'inner-reference', use: 'ReferenceBlockModel', flowEngine: table.flowEngine });
    inner.setParent(outer);
    table.setParent(inner);
    expect(table.getPersonalizationIdentity()).toEqual({
      tableUid: 'table',
      referencePath: ['outer-reference', 'inner-reference'],
    });
  });

  it('offers readable configured fields hidden by a display rule while retaining that rule in rendering', async () => {
    const { table, columns } = fixture();
    await table.personalization.activate(table.getPersonalizationIdentity(), table.getPersonalizationOwner());
    columns[1].setHidden(true);
    expect(table.getPersonalizableColumns().map((column) => column.uid)).toEqual(['first', 'second']);
    expect(table.getColumns().find((column) => column.key === 'second')?.hidden).toBe(true);
  });
});
