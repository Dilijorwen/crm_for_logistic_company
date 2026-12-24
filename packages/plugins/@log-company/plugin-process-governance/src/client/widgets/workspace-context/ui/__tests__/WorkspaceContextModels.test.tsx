/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { type ReactElement } from 'react';
import { fireEvent, render } from '@testing-library/react';
import {
  FlowEngineProvider,
  FlowViewContextProvider,
  FlowModelRenderer,
  createBlockScopedEngine,
  FlowContext,
  FlowEngine,
  FlowModel,
  FlowRuntimeContext,
  SingleRecordResource,
} from '@nocobase/flow-engine';
import { Application, CollectionBlockModel, EditFormModel, PluginFlowEngine } from '@nocobase/client';
import { describe, expect, it, vi } from 'vitest';
import { assertModelConstructor, httpRequests } from '../../../../shared/lib/__tests__/workspaceFixtures';
import {
  LogisticsWorkspaceNewRunActionModel,
  LogisticsWorkspacePopupActionModel,
} from '../../../../features/workspace-actions';
import { LogisticsWorkspaceContextBlockModel, LogisticsWorkspaceTabsBlockModel } from '../WorkspaceContextModels';

describe('native workspace source context', () => {
  it.each([
    ['lclogworknewrun', LogisticsWorkspaceNewRunActionModel, 'lcwsnewruncontext', 'dialog'],
    ['lcwsrecordpopup', LogisticsWorkspacePopupActionModel, 'lcwsruncontext', 'dialog'],
    ['lclogworknewrun', LogisticsWorkspaceNewRunActionModel, 'lcwsnewruncontext', 'embed'],
    ['lcwsrecordpopup', LogisticsWorkspacePopupActionModel, 'lcwsruncontext', 'embed'],
  ] as const)('учитывает встроенный возврат в окне %s (вариант %#)', async (uid, action, blockUid, mode) => {
    const app = new Application();
    const engine = app.flowEngine;
    await new PluginFlowEngine({}, app).load();
    const trip = { number: 1, runIds: ['10'], vehicles: [], shipmentCount: 0 };
    vi.spyOn(engine.context.api, 'request').mockResolvedValue({
      data: { data: [], meta: { workspace: { trips: [trip] } } },
    });
    engine.context.acl.setData({ allowAll: true });
    engine.context.defineProperty('flowSettingsEnabled', { value: false });
    engine.context.defineProperty('themeToken', { value: { colorBgLayout: '#fff' } });
    const close = vi.fn().mockResolvedValue(false);
    const creation = uid === 'lclogworknewrun';
    const inputArgs = {
      viewUid: uid,
      collectionName: 'transport_runs',
      workspaceRunId: creation ? null : '10',
      formData: {},
    };
    const view = { inputArgs, close, type: mode };
    engine.context.defineProperty('view', { value: view });
    const open = vi.fn(async (_options: { content: (view: unknown) => ReactElement }) => undefined);
    engine.context.defineProperty('viewer', { value: { open } });
    class EmptyDraft extends FlowModel {
      render() {
        return <input aria-label="Номер ТС" />;
      }
    }
    const model = engine.createModel<LogisticsWorkspaceContextBlockModel>({
      uid: blockUid,
      use: LogisticsWorkspaceContextBlockModel,
      props: { entity: 'run', creation },
      subModels: { grid: { use: EmptyDraft } },
    });
    vi.spyOn(engine, 'loadOrCreateModel').mockResolvedValue(model);
    const popup = engine.createModel({
      uid,
      use: action,
      stepParams: {
        popupSettings: {
          openView: {
            dataSourceKey: 'main',
            collectionName: 'transport_runs',
            mode,
            size: 'large',
            navigation: false,
          },
        },
      },
    });
    await popup.applyFlow('popupSettings', inputArgs);
    const content = open.mock.calls[0][0].content(view);
    const page = render(
      <FlowEngineProvider engine={engine}>
        <FlowViewContextProvider context={engine.context}>{content}</FlowViewContextProvider>
      </FlowEngineProvider>,
    );
    const input = await page.findByRole('textbox', { name: 'Номер ТС' });
    const navigation = page.getByRole('navigation', { name: 'Навигация по процессу' });
    expect(await page.findByRole('heading', { name: creation ? 'Новый процесс' : 'Процесс №1' })).toBeVisible();
    expect(page.container.firstElementChild).toBe(navigation);
    expect(navigation).not.toContainElement(input);
    if (mode === 'embed') {
      expect(page.queryByRole('button', { name: 'К списку процессов' })).toBeNull();
      return;
    }
    const back = page.getByRole('button', { name: 'К списку процессов' });
    expect(navigation).toContainElement(back);
    fireEvent.change(input, { target: { value: 'A001' } });
    fireEvent.click(back);
    expect(close).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith();
    expect(input).toHaveValue('A001');
  });

  it.each([
    ['shipment', 'shipments', '100'],
    ['run', 'transport_runs', '10'],
  ])('saves %s through its source endpoint with a defined key', async (entity, collectionName, id) => {
    const app = new Application();
    const engine = app.flowEngine;
    engine.context.defineProperty('app', { value: app });
    engine.context.defineProperty('view', {
      value: {
        inputArgs: {
          collectionName: 'logistics_work_items',
          filterByTk: '10:100',
          workspaceRunId: '10',
          workspaceShipmentId: '100',
          associationName: 'transport_runs.shipments',
        },
      },
    });
    engine.context.dataSourceManager.getDataSource('main')?.addCollection({
      name: collectionName,
      filterTargetKey: 'id',
      fields: [{ name: 'id', type: 'string', interface: 'input' }],
    });
    const source = engine.createModel({ use: LogisticsWorkspaceContextBlockModel, props: { entity } });
    const form = engine.createModel<EditFormModel>({
      use: EditFormModel,
      parentId: source.uid,
      stepParams: {
        resourceSettings: {
          init: {
            dataSourceKey: 'main',
            collectionName,
            associationName: null,
            sourceId: null,
            filterByTk:
              entity === 'run' ? '{{ctx.view.inputArgs.workspaceRunId}}' : '{{ctx.view.inputArgs.workspaceShipmentId}}',
          },
        },
      },
    });
    const resolved = await form.context.resolveJsonTemplate({ ...form.getResourceSettingsInitParams() });
    const init = CollectionBlockModel.globalFlowRegistry.getFlow('resourceSettings')?.getStep('init')?.serialize()
      .handler;
    expect(init).toBeTypeOf('function');
    await init?.(new FlowRuntimeContext(form, 'resourceSettings'), resolved);
    if (!(form.resource instanceof SingleRecordResource)) throw new Error('Ожидался ресурс одной записи');
    form.resource.setAPIClient(app.apiClient);
    const request = vi.spyOn(app.apiClient, 'request').mockResolvedValue({ data: { data: { id } } });
    await form.resource.save({ id }, { refresh: false });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${collectionName}:update`, params: expect.objectContaining({ filterByTk: id }) }),
    );
    request.mockRestore();
  });

  it('isolates shipment section tabs from the outer run/shipment tab navigation', () => {
    const engine = new FlowEngine();
    const outer = {
      inputArgs: { tabUid: 'lcwsshiptab', workspaceShipmentId: '100' },
      navigation: { viewParams: { tabUid: 'lcwsshiptab' } },
    };
    engine.context.defineProperty('view', { value: outer });
    const tabs = engine.createModel({ use: LogisticsWorkspaceTabsBlockModel });
    expect(tabs.context.view.inputArgs.tabUid).toBeUndefined();
    expect(tabs.context.view.navigation).toBeUndefined();
    expect(tabs.context.view.inputArgs.workspaceShipmentId).toBe('100');
    expect(outer.inputArgs.tabUid).toBe('lcwsshiptab');
  });
  it.each(['lcwsruntreecontext', 'lcwsrunhistorycontext'])(
    'рендерит %s одним блоком без лишней карточки и заголовка ТС',
    async (uid) => {
      const app = new Application();
      const engine = app.flowEngine;
      const request = vi.spyOn(app.apiClient, 'request');
      engine.context.defineProperty('view', { value: { inputArgs: { filterByTk: '10:100' } } });
      class Content extends FlowModel {
        render() {
          return <div>Содержимое вкладки</div>;
        }
      }
      const model = engine.createModel<LogisticsWorkspaceContextBlockModel>({
        uid,
        use: LogisticsWorkspaceContextBlockModel,
        props: { entity: 'run' },
        subModels: { grid: { use: Content } },
      });
      const rendered = render(
        <FlowEngineProvider engine={engine}>
          <FlowModelRenderer model={model} />
        </FlowEngineProvider>,
      );
      expect(await rendered.findByText('Содержимое вкладки')).toBeTruthy();
      expect(rendered.container.querySelector('.ant-card')).toBeNull();
      expect(httpRequests(request, 'transport_runs:get')).toHaveLength(0);
      expect(model.context.view.inputArgs.filterByTk).toBe('10');
    },
  );
  it('passes the real source key to nested blocks without changing the popup key', () => {
    const engine = new FlowEngine();
    const parent = engine.createModel({ use: FlowModel });
    const popupView = {
      inputArgs: { collectionName: 'logistics_work_items', filterByTk: '10:100' },
      close: () => undefined,
    };
    parent.context.defineProperty('view', { value: popupView });
    for (const [entity, collectionName, filterByTk] of [
      ['run', 'transport_runs', '10'],
      ['shipment', 'shipments', '100'],
    ]) {
      const context = engine.createModel({
        use: LogisticsWorkspaceContextBlockModel,
        parentId: parent.uid,
        props: { entity },
      });
      expect(context.context.view.inputArgs).toMatchObject({
        collectionName,
        filterByTk,
        sourceId: null,
        associationName: null,
      });
      expect(context.context.view.close).toBe(popupView.close);
    }
    expect(popupView.inputArgs.filterByTk).toBe('10:100');
  });

  it('keeps each numbered shipment editor isolated from the first shipment and other editors', async () => {
    const parent = new FlowEngine();
    parent.context.defineProperty('view', {
      value: { inputArgs: { filterByTk: '10:100', workspaceRunId: '10', workspaceShipmentId: '100' } },
    });
    parent.registerModels({ LogisticsWorkspaceContextBlockModel });
    const template = parent.createModel({
      uid: 'shared-editor',
      use: LogisticsWorkspaceContextBlockModel,
      props: { entity: 'shipment', isolated: true },
    });
    const engines = ['101', '102'].map((id) => {
      const engine = createBlockScopedEngine(parent);
      const context = new FlowContext();
      context.addDelegate(parent.context);
      context.defineProperty('view', {
        value: {
          inputArgs: { collectionName: 'shipments', filterByTk: id, workspaceShipmentId: id, workspaceRunId: '10' },
        },
      });
      const serialized = template.serialize();
      const use: unknown = serialized.use;
      if (typeof use !== 'string') assertModelConstructor(use);
      const model = engine.createModel({ ...serialized, use }, { delegateToParent: false, delegate: context });
      expect(model).not.toBe(template);
      expect(model.context.record).toEqual({ id });
      expect(model.context.view.inputArgs.filterByTk).toBe(id);
      return engine;
    });
    expect(template.context.view.inputArgs.filterByTk).toBe('100');
    expect(engines[0].getModel('shared-editor')?.context.record).toEqual({ id: '101' });
    expect(engines[1].getModel('shared-editor')?.context.record).toEqual({ id: '102' });
    engines.forEach((engine) => engine.unlinkFromStack());
  });

  it('keeps create form defaults and never invents a shipment for an empty run', () => {
    const engine = new FlowEngine();
    engine.context.defineProperty('view', {
      value: { inputArgs: { filterByTk: '10:0', formData: { runs: [{ id: '10' }] } } },
    });
    const empty = engine.createModel({ use: LogisticsWorkspaceContextBlockModel, props: { entity: 'shipment' } });
    expect(empty.context.view.inputArgs.filterByTk).toBeNull();
    const create = engine.createModel({
      use: LogisticsWorkspaceContextBlockModel,
      props: { entity: 'shipment', creation: true },
    });
    expect(create.context.view.inputArgs).toMatchObject({
      collectionName: 'shipments',
      filterByTk: null,
      formData: { runs: [{ id: '10' }] },
    });
  });

  it('resolves resource templates to real source IDs through nested models and replaces the outer row record', async () => {
    const engine = new FlowEngine();
    engine.context.defineProperty('view', {
      value: {
        inputArgs: {
          collectionName: 'logistics_work_items',
          filterByTk: '10:100',
          workspaceRunId: '10',
          workspaceShipmentId: '100',
        },
      },
    });
    engine.context.defineProperty('record', { value: { id: '10:100' } });
    for (const [entity, id] of [
      ['run', '10'],
      ['shipment', '100'],
    ]) {
      const source = engine.createModel({ use: LogisticsWorkspaceContextBlockModel, props: { entity } });
      const nested = engine.createModel({ use: FlowModel, parentId: source.uid });
      expect(nested.context.record).toEqual({ id });
      expect(
        await nested.context.resolveJsonTemplate({
          run: '{{ctx.view.inputArgs.workspaceRunId}}',
          shipment: '{{ctx.view.inputArgs.workspaceShipmentId}}',
        }),
      ).toEqual({ run: '10', shipment: '100' });
    }
  });
});
