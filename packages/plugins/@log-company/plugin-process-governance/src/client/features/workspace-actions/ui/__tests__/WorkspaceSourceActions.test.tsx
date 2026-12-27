/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React from 'react';
import { App, ConfigProvider, Form } from 'antd';
import { Application, PluginFlowEngine, TableBlockModel, confirm } from '@nocobase/client';
import {
  type CreateModelOptions,
  FlowEngineGlobalsContextProvider,
  FlowEngineProvider,
  FlowModel,
  FlowModelRenderer,
} from '@nocobase/flow-engine';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { httpRequests, requireModel } from '../../../../shared/lib/__tests__/workspaceFixtures';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  NewProcessEditor,
  ProcessEditor,
  ProcessForm,
  ProcessLayout,
  LogisticsWorkspaceVehicleSectionModel,
} from '../ProcessVehicles';
import { ScopedNativeBlock, type CargoWorkspaceProps } from '../../../../shared/ui';
import { useWorkspaceRunPermissions } from '../../model/useWorkspaceRunPermissions';
import { LogisticsWorkspaceOpenDeletionActionModel } from '../../model/WorkspaceOpenDeletionActionModel';
import { LogisticsWorkspaceDisassociateActionModel } from '../WorkspaceShipmentActions';
import { WorkspaceShipmentDetachButton } from '../WorkspaceShipmentDetachButton';
import {
  LogisticsWorkspaceCreateFormModel,
  LogisticsWorkspaceScopedSelectFieldModel,
  LogisticsWorkspaceShipmentFieldsGridModel,
  ShipmentSynchronizedEditFormModel,
} from '../../../synchronize-shipment-form';
import {
  LogisticsWorkspaceShipmentFoldGridModel,
  LogisticsWorkspaceShipmentSubformModel,
} from '../../../synchronize-shipment-form/model/WorkspaceShipmentSubformModel';

function isRequestRow(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requestRows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.every(isRequestRow)) throw new Error('Ожидался массив записей в запросе');
  return value;
}

function submittedShipments(data: unknown) {
  if (!isRequestRow(data)) throw new Error('Ожидались данные ТС');
  return requestRows(data.shipments);
}

function fixture() {
  const engine = new Application().flowEngine;
  engine.registerModels({ TableBlockModel, LogisticsWorkspaceDisassociateActionModel });
  engine.registerActions({ confirm });
  const source = engine.context.dataSourceManager.getDataSource('main');
  source?.addCollection({
    name: 'shipments',
    filterTargetKey: 'id',
    fields: [{ name: 'id', type: 'bigInt', interface: 'integer' }],
  });
  source?.addCollection({
    name: 'transport_runs',
    filterTargetKey: 'id',
    fields: [
      { name: 'id', type: 'bigInt', interface: 'integer' },
      { name: 'shipments', type: 'belongsToMany', interface: 'm2m', target: 'shipments' },
    ],
  });
  engine.context.acl.setData({ allowAll: true });
  const host = engine.createModel({ use: FlowModel });
  return { engine, host };
}

async function mountUnifiedForm({
  inline = false,
  vehicles = false,
  sharedCard = false,
  beforeVehicleRead = undefined as ((id: string) => Promise<void>) | undefined,
  beforeVehicleUpdate = undefined as (() => Promise<void>) | undefined,
  withFold = false,
  editing = false,
  withContract = false,
  employeeRole = '',
  restricted = false,
  workspaceCargoOrderIds = undefined as string[] | undefined,
} = {}) {
  const app = new Application();
  const engine = app.flowEngine;
  await new PluginFlowEngine({}, app).load();
  if (workspaceCargoOrderIds) {
    app.addComponents({
      CargoWorkspace: ({ render }: Partial<CargoWorkspaceProps>) => (
        <>
          {render?.({
            byShipment: new Map(),
            loading: false,
            canBind: true,
            open: vi.fn(),
            renderDraft: (draft) => (
              <>
                <span>{draft.orderIds.join(',')}</span>
                <button type="button" onClick={() => draft.onEditing(true)}>
                  Ввод заказа
                </button>
                <button
                  type="button"
                  onClick={() => {
                    draft.onChange(
                      [...draft.orderIds, '40'],
                      [{ client_id: '23', goods: [{ name: 'Лампа', quantity: 1 }] }],
                    );
                    draft.onEditing(false);
                  }}
                >
                  Добавить к карточке ДТ
                </button>
              </>
            ),
          })}
        </>
      ),
    });
  }
  engine.registerModels({
    LogisticsWorkspaceVehicleSectionModel,
    EditFormModel: ShipmentSynchronizedEditFormModel,
    LogisticsWorkspaceCreateFormModel,
    LogisticsWorkspaceShipmentSubformModel,
    LogisticsWorkspaceShipmentFoldGridModel,
    LogisticsWorkspaceShipmentFieldsGridModel,
    LogisticsWorkspaceScopedSelectFieldModel,
  });
  engine.context.acl.setData(
    restricted
      ? {
          resources: ['shipments', 'transport_runs'],
          actions: {
            'transport_runs:create': { fields: ['shipments'] },
            'transport_runs:update': { fields: ['shipments'] },
            'transport_runs:view': { fields: ['shipments'] },
            'shipments:create': { fields: ['invoice_number', 'status'] },
            'shipments:update': { fields: ['invoice_number', 'status'] },
            'shipments:view': { fields: ['invoice_number', 'status', 'shipment_number'] },
          },
        }
      : { allowAll: true },
  );
  engine.context.defineProperty('flowSettingsEnabled', { value: false });
  const onClose = vi.fn();
  engine.context.defineProperty('view', {
    value: {
      close: onClose,
      inputArgs: {
        dataSourceKey: 'main',
        collectionName: 'transport_runs',
        workspaceCargoOrderIds,
        ...(editing ? { filterByTk: '10' } : {}),
      },
    },
  });
  const source = engine.context.dataSourceManager.getDataSource('main');
  source?.addCollection({
    name: 'shipments',
    filterTargetKey: 'id',
    fields: [
      { name: 'id', type: 'bigInt', interface: 'integer' },
      { name: 'shipment_number', type: 'integer', interface: 'integer' },
      { name: 'invoice_number', type: 'string', interface: 'input', uiSchema: { title: 'Инвойс' } },
    ],
  });
  if (restricted) {
    source?.addCollection({
      name: 'customs_warehouses',
      filterTargetKey: 'id',
      fields: [{ name: 'id', type: 'bigInt', interface: 'integer' }],
    });
    source?.getCollection('shipments')?.addField({
      name: 'customs_warehouse',
      type: 'belongsTo',
      interface: 'm2o',
      target: 'customs_warehouses',
      targetKey: 'id',
      uiSchema: { title: 'СВХ' },
    });
  }
  const employeeFields = employeeRole ? [employeeRole, employeeRole + 's'] : [];
  if (employeeRole) {
    source?.addCollection({
      name: 'users',
      filterTargetKey: 'id',
      titleField: 'nickname',
      fields: [
        { name: 'id', type: 'bigInt', interface: 'integer' },
        { name: 'nickname', type: 'string', interface: 'input' },
      ],
    });
  }
  source?.addCollection({
    name: 'transport_runs',
    filterTargetKey: 'id',
    fields: [
      { name: 'id', type: 'bigInt', interface: 'integer' },
      ...employeeFields.map((name, index) => ({
        name,
        type: index ? 'belongsToMany' : 'belongsTo',
        interface: index ? 'm2m' : 'm2o',
        target: 'users',
        targetKey: 'id',
        uiSchema: {
          title: name,
          'x-component-props': { multiple: Boolean(index), fieldNames: { value: 'id', label: 'nickname' } },
        },
      })),
      {
        name: 'shipments',
        type: 'belongsToMany',
        interface: 'm2m',
        target: 'shipments',
        targetKey: 'id',
        uiSchema: { title: 'Карточки ДТ' },
      },
    ],
  });
  const field = (fieldPath: string) => ({
    dataSourceKey: 'main',
    collectionName: 'transport_runs',
    fieldPath,
  });
  const contractInput = {
    uid: 'unified-test-contract-input',
    use: 'LogisticsWorkspaceScopedSelectFieldModel',
    stepParams: {
      selectSettings: {
        dataScope: {
          filter: {
            logic: '$and',
            items: [
              { path: 'importers.id', operator: '$eq', value: '{{ ctx.item.value.company.id }}' },
              { path: 'importers.id', operator: '$notEmpty', value: true },
              { path: 'is_active', operator: '$isTruly', value: true },
            ],
          },
        },
      },
    },
  };
  const contractItem = {
    uid: 'unified-test-contract',
    use: 'FormItemModel',
    stepParams: { fieldSettings: { init: field('shipments.contract_record') } },
    subModels: { field: contractInput },
  };
  if (withContract) {
    source?.addCollection({
      name: 'our_companies',
      filterTargetKey: 'id',
      fields: [{ name: 'id', type: 'bigInt', interface: 'integer' }],
    });
    source?.addCollection({
      name: 'contracts',
      filterTargetKey: 'id',
      titleField: 'name',
      fields: [
        { name: 'id', type: 'bigInt', interface: 'integer' },
        { name: 'name', type: 'string', interface: 'input' },
        { name: 'is_active', type: 'boolean', interface: 'checkbox' },
        { name: 'importers', type: 'belongsToMany', interface: 'm2m', target: 'our_companies', targetKey: 'id' },
      ],
    });
    const shipments = source?.getCollection('shipments');
    shipments?.addField({
      name: 'company',
      type: 'belongsTo',
      interface: 'm2o',
      target: 'our_companies',
      targetKey: 'id',
    });
    shipments?.addField({
      name: 'contract_record',
      type: 'belongsTo',
      interface: 'm2o',
      target: 'contracts',
      targetKey: 'id',
      uiSchema: { title: 'Контракт', 'x-component-props': { fieldNames: { label: 'name', value: 'id' } } },
    });
  }
  const invoiceField = {
    use: 'FormItemModel',
    stepParams: {
      fieldSettings: { init: field('shipments.invoice_number') },
      editItemSettings: { required: { required: true } },
    },
    subModels: { field: { use: 'InputFieldModel' } },
  };
  const editorFields: CreateModelOptions[] = withFold
    ? [
        {
          use: 'LogisticsWorkspaceShipmentFoldGridModel',
          props: { workspaceSectionTitle: 'Инвойс и товары' },
          subModels: { items: [invoiceField] },
        },
      ]
    : [invoiceField, ...(withContract ? [contractItem] : [])];
  if (restricted) {
    editorFields.push({
      use: 'LogisticsWorkspaceShipmentFoldGridModel',
      props: { workspaceSectionTitle: 'Таможенное оформление' },
      subModels: {
        items: [
          {
            use: 'FormItemModel',
            stepParams: { fieldSettings: { init: field('shipments.customs_warehouse') } },
            subModels: { field: { use: 'LogisticsWorkspaceScopedSelectFieldModel' } },
          },
        ],
      },
    });
  }
  const onChange = vi.fn();
  const pickerUid = 'unified-test-shipment-field';
  const processVehicles = ['10', '11', '12'].map((id) => ({
    id,
    run_number: Number(id) + (sharedCard ? 36 : 0),
    registration_number: 'AUTO-' + id,
    sourceIds: [],
    shipmentIds: sharedCard && id !== '12' ? [id, '101'] : [id],
  }));
  let sharedInvoice = 'INV-COMMON';
  engine.setModelRepository({
    findOne: vi.fn(async (query) =>
      query?.uid === 'lcwsrunform' || query?.uid === 'lcwscreaterun'
        ? {
            ...model.serialize(),
            use: query.uid === 'lcwsrunform' ? 'EditFormModel' : 'LogisticsWorkspaceCreateFormModel',
            stepParams: {
              resourceSettings: {
                init: {
                  dataSourceKey: 'main',
                  collectionName: 'transport_runs',
                  ...(query.uid === 'lcwsrunform' ? { filterByTk: '{{ctx.view.inputArgs.workspaceRunId}}' } : {}),
                },
              },
            },
          }
        : query?.parentId === pickerUid && query?.subKey === 'grid-block'
          ? {
              uid: 'native-shipment-picker',
              use: 'BlockGridModel',
              subModels: {
                items: [
                  {
                    use: 'TableSelectModel',
                    stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'shipments' } } },
                    subModels: {
                      columns: [
                        {
                          use: 'TableColumnModel',
                          stepParams: {
                            fieldSettings: {
                              init: { dataSourceKey: 'main', collectionName: 'shipments', fieldPath: 'invoice_number' },
                            },
                          },
                          subModels: { field: { use: 'DisplayTextFieldModel' } },
                        },
                      ],
                    },
                  },
                ],
              },
            }
          : null,
    ),
    save: vi.fn(),
    destroy: vi.fn(),
    move: vi.fn(),
    duplicate: vi.fn(),
  });
  const model = engine.createModel<LogisticsWorkspaceCreateFormModel | ShipmentSynchronizedEditFormModel>({
    use: editing ? 'EditFormModel' : 'LogisticsWorkspaceCreateFormModel',
    props: { workspaceUnified: true },
    stepParams: {
      resourceSettings: {
        init: { dataSourceKey: 'main', collectionName: 'transport_runs', ...(editing ? { filterByTk: '10' } : {}) },
      },
    },
    subModels: {
      actions: [
        {
          use: 'FormSubmitActionModel',
          stepParams: {
            buttonSettings: { general: { title: 'Сохранить ТС', type: 'primary' } },
            submitSettings: { afterSuccess: { actionAfterSuccess: editing ? 'stay' : 'previous' } },
          },
        },
      ],
      grid: {
        use: 'FormGridModel',
        subModels: {
          items: [
            ...employeeFields.map((name) => ({
              use: 'FormItemModel',
              stepParams: { fieldSettings: { init: field(name) } },
              subModels: { field: { use: 'LogisticsWorkspaceScopedSelectFieldModel' } },
            })),
            ...(vehicles
              ? [{ use: 'LogisticsWorkspaceVehicleSectionModel', props: { label: 'Основные данные' } }]
              : []),
            {
              use: 'FormItemModel',
              stepParams: { fieldSettings: { init: field('shipments') } },
              subModels: {
                field: {
                  uid: pickerUid,
                  use: 'LogisticsWorkspaceShipmentSubformModel',
                  stepParams: {
                    subFormListSettings: { allowSelectExistingRecord: { allowSelectExistingRecord: true } },
                    selectExitRecordSettings: { openView: { mode: 'dialog', size: 'large' } },
                  },
                  subModels: {
                    grid: {
                      use: 'LogisticsWorkspaceShipmentFieldsGridModel',
                      subModels: { items: editorFields },
                    },
                  },
                },
              },
            },
          ],
        },
      },
    },
  });
  const request = vi.spyOn(engine.context.api, 'request').mockImplementation(async (config) => {
    if (!('url' in config)) throw new Error('Ожидался HTTP-запрос');
    const url = String(config.url);
    if (url.includes('transport_runs:update')) await beforeVehicleUpdate?.();
    if (sharedCard && url.includes('transport_runs:update')) {
      const data = config.data;
      if (!isRequestRow(data)) throw new Error('Ожидались данные ТС');
      const patch = data.shipments == null ? undefined : requestRows(data.shipments).find((row) => row.id === '101');
      if (patch?.invoice_number !== undefined) {
        if (typeof patch.invoice_number !== 'string') throw new Error('Ожидался номер инвойса');
        sharedInvoice = patch.invoice_number;
      }
      if (Array.isArray(data._workspaceDetachedShipmentIds) && data._workspaceDetachedShipmentIds.includes('101')) {
        const vehicle = processVehicles.find((item) => item.id === String(config.params?.filterByTk));
        if (vehicle) vehicle.shipmentIds = [vehicle.id];
        processVehicles.splice(1);
      }
    }
    if (url.includes('logistics_work_items:list')) {
      const trip = {
        number: 8,
        runIds: processVehicles.map(({ id }) => id),
        shipmentCount: 3,
        cardNumbers: { 10: 1, 101: 2, 11: 3, 12: 4 },
        vehicles: processVehicles,
      };
      return { data: { data: [], meta: { workspace: { trips: [trip] } } } };
    }
    if (employeeRole && url.includes('users:list')) {
      const data = ['Первый', 'Второй', 'Третий'].map((nickname, index) => ({ id: index + 1, nickname }));
      return { data: { data, meta: { count: data.length, page: 1, pageSize: 40 } } };
    }
    if (url.includes('contracts:list')) {
      return { data: { data: [], meta: { count: 0, page: 1, pageSize: 40 } } };
    }
    const selectedShipment = {
      id: editing ? '103' : '101',
      shipment_number: editing ? 23 : 21,
      invoice_number: editing ? 'INV-THIRD' : 'INV-EXISTING',
    };
    if (url.includes('shipments:list')) {
      return { data: { data: [selectedShipment], meta: { count: 1, page: 1, pageSize: 20 } } };
    }
    if (url.includes('shipments:get')) {
      return {
        data: {
          data: {
            ...selectedShipment,
            company: { id: '51', name: 'Импортер' },
            contract_record: { id: '61', name: 'Контракт' },
            manager_comment: 'Сохранённый комментарий',
          },
        },
      };
    }
    if (url.includes('transport_runs:get')) {
      if (vehicles && editing) {
        const id = String(config.params?.filterByTk);
        await beforeVehicleRead?.(id);
        const shipments = [{ id, shipment_number: Number(id), invoice_number: 'INV-' + id }];
        if (processVehicles.find((item) => item.id === id)?.shipmentIds.includes('101')) {
          shipments.push({ id: '101', shipment_number: 42, invoice_number: sharedInvoice });
        }
        return { data: { data: { id, shipments }, meta: { currentFilterByTk: id } } };
      }
      return {
        data: {
          data: {
            id: '10',
            shipments: [
              { id: '101', shipment_number: 21, invoice_number: 'INV-EXISTING' },
              { id: '102', shipment_number: 22, invoice_number: 'INV-KEEP' },
            ],
          },
          meta: { currentFilterByTk: '10' },
        },
      };
    }
    return { data: { data: { id: '10' } } };
  });
  render(
    <App>
      <FlowEngineProvider engine={engine}>
        <FlowEngineGlobalsContextProvider>
          {vehicles && editing ? (
            <ProcessEditor host={model} runId="10">
              <ProcessForm>
                <FlowModelRenderer model={model} />
              </ProcessForm>
            </ProcessEditor>
          ) : vehicles ? (
            <ProcessLayout title="Новый процесс">
              <NewProcessEditor host={model}>
                <FlowModelRenderer model={model} />
              </NewProcessEditor>
            </ProcessLayout>
          ) : inline ? (
            <ScopedNativeBlock
              host={model}
              templateUid="lcwscreaterun"
              runDraft={{ joinRunId: '301', onChange, onClose }}
            />
          ) : (
            <FlowModelRenderer model={model} />
          )}
        </FlowEngineGlobalsContextProvider>
      </FlowEngineProvider>
    </App>,
  );
  return { model, request, onChange, onClose };
}

describe('FlowEngine permissions and shared native detach action', () => {
  it.each(['transport_runs', 'shipments'])('opens the deletion page with delete permission on %s', async (resource) => {
    const app = new Application();
    await new PluginFlowEngine({}, app).load();
    const engine = app.flowEngine;
    engine.context.acl.setMeta({
      dataSources: { main: { resources: [resource], actions: { [`${resource}:destroy`]: {} } } },
    });
    const model = engine.createModel({ use: LogisticsWorkspaceOpenDeletionActionModel });
    model.context.defineProperty('resourceName', { value: 'logistics_work_items' });
    render(
      <MemoryRouter>
        <FlowEngineProvider engine={engine}>
          <FlowEngineGlobalsContextProvider>
            <Routes>
              <Route path="/" element={<FlowModelRenderer model={model} />} />
              <Route path="/admin/logistics-delete" element={<h2>Удаление ТС и карточек ДТ</h2>} />
            </Routes>
          </FlowEngineGlobalsContextProvider>
        </FlowEngineProvider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Удалить процессы, ТС и карточки ДТ' }));
    expect(await screen.findByRole('heading', { name: 'Удаление ТС и карточек ДТ' })).toBeVisible();
  });

  it('does not render a deletion button for a role with read-only access', async () => {
    const app = new Application();
    await new PluginFlowEngine({}, app).load();
    const engine = app.flowEngine;
    engine.context.acl.setData({ strategy: { actions: ['view'] } });
    const model = engine.createModel({ use: LogisticsWorkspaceOpenDeletionActionModel });
    model.context.defineProperty('resourceName', { value: 'logistics_work_items' });

    await model.dispatchEvent('beforeRender');
    render(<MemoryRouter>{model.render()}</MemoryRouter>);

    expect(screen.queryByRole('button', { name: 'Удалить процессы, ТС и карточки ДТ' })).not.toBeInTheDocument();
  });

  it('allows the native administrator without the legacy ACL React provider', async () => {
    const { host } = fixture();
    const { result } = renderHook(() => useWorkspaceRunPermissions(host, '10'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ canCreate: true, canAssociate: true });
  });

  it('keeps create and association field permissions separate', async () => {
    const { engine, host } = fixture();
    engine.context.acl.setData({
      resources: ['shipments', 'transport_runs'],
      actions: { 'transport_runs:update': { fields: ['shipments'] } },
    });
    const { result } = renderHook(() => useWorkspaceRunPermissions(host, '10'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ canCreate: false, canAssociate: true });
    const denied = fixture();
    denied.engine.context.acl.setData({});
    const { result: blocked } = renderHook(() => useWorkspaceRunPermissions(denied.host, '10'));
    await waitFor(() => expect(blocked.current.loading).toBe(false));
    expect(blocked.current).toMatchObject({ canCreate: false, canAssociate: false });
  });

  it('renders a working detach icon in the sidebar and removes only the current run association', async () => {
    const { engine, host } = fixture();
    const request = vi.spyOn(engine.context.api, 'request').mockResolvedValue({ data: { data: [], meta: {} } });
    const baseline = new Set<string>();
    engine.forEachModel((model) => baseline.add(model.uid));
    const rendered = render(
      <ConfigProvider>
        <App>
          <FlowEngineProvider engine={engine}>
            <FlowEngineGlobalsContextProvider>
              <WorkspaceShipmentDetachButton host={host} runId="10" shipmentId="101" />
            </FlowEngineGlobalsContextProvider>
          </FlowEngineProvider>
        </App>
      </ConfigProvider>,
    );
    const button = await screen.findByRole('button', { name: 'Отвязать' });
    await waitFor(() => expect(button).not.toBeDisabled());
    const confirmation = vi.fn(async () => true);
    engine.context.defineProperty('modal', { value: { confirm: confirmation } });
    fireEvent.click(button);
    await waitFor(() => expect(httpRequests(request, 'shipments:remove')).not.toHaveLength(0));
    const mutation = httpRequests(request, 'shipments:remove')[0];
    expect(mutation?.url).toContain('transport_runs/10/shipments:remove');
    expect(JSON.stringify(mutation)).toContain('101');
    expect(httpRequests(request, ':destroy')).toHaveLength(0);
    expect(confirmation).toHaveBeenCalledOnce();
    rendered.unmount();
    const remaining = new Set<string>();
    engine.forEachModel((model) => remaining.add(model.uid));
    expect(remaining).toEqual(baseline);
  });

  it('submits the native create form with its run even when the run selector is not rendered', async () => {
    const { engine } = fixture();
    const request = vi.spyOn(engine.context.api, 'request').mockResolvedValue({ data: { data: { id: '101' } } });
    const formHook = renderHook(() => Form.useForm());
    const form = formHook.result.current[0];
    render(
      <Form form={form} initialValues={{ runs: [{ id: '10' }], chinese_client: { id: '1' }, company: { id: '2' } }} />,
    );
    const model = engine.createModel<LogisticsWorkspaceCreateFormModel>({
      use: LogisticsWorkspaceCreateFormModel,
      stepParams: { resourceSettings: { init: { dataSourceKey: 'main', collectionName: 'shipments' } } },
    });
    model.context.defineProperty('form', { value: form });
    model.context.defineProperty('view', { value: { inputArgs: { collectionName: 'shipments' } } });
    const linked = requireModel(
      engine.createModel({
        use: TableBlockModel,
        stepParams: {
          resourceSettings: {
            init: {
              dataSourceKey: 'main',
              collectionName: 'shipments',
              associationName: 'transport_runs.shipments',
              sourceId: '10',
            },
          },
        },
      }),
      TableBlockModel,
    );
    linked.resource.setSourceId('10');
    const refresh = vi.spyOn(linked.resource, 'refresh').mockResolvedValue(undefined);
    await model.submit();
    const create = httpRequests(request, 'shipments:create')[0];
    expect(create).toBeDefined();
    expect(JSON.stringify(create?.data)).toContain('"runs":[{"id":"10"}]');
    expect(refresh).toHaveBeenCalledOnce();
  });

  async function selectShipmentAction(label: string) {
    fireEvent.click(await screen.findByRole('button', { name: /Добавить карточку ДТ/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: label }));
  }

  it('сохраняет заказы из реестра только с целевой ДТ и не отправляет незавершённый заказ', async () => {
    const { model, request } = await mountUnifiedForm({ vehicles: true, workspaceCargoOrderIds: ['38', '39'] });
    expect(await screen.findByText('38,39')).toBeVisible();
    const graph = within(screen.getByRole('region', { name: 'Связи процесса' }));
    expect(await graph.findByRole('button', { name: /КГ-38/ })).toHaveTextContent('К привязке');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'INV-38' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ввод заказа' }));
    await act(async () => {
      await expect(model.submit()).rejects.toThrow(/заказ карго/);
    });
    expect(httpRequests(request, 'transport_runs:create')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить к карточке ДТ' }));
    expect(await screen.findByText('38,39,40')).toBeVisible();
    await selectShipmentAction('Создать новую карточку ДТ');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'INV-41' } });
    fireEvent.click(graph.getByRole('button', { name: /Новый заказ 1/ }));
    expect(screen.getByRole('textbox')).toHaveValue('INV-38');
    await model.submit();
    const shipments = submittedShipments(httpRequests(request, 'transport_runs:create')[0].data);
    expect(shipments).toHaveLength(2);
    expect(shipments[0]).toMatchObject({
      invoice_number: 'INV-38',
      _workspaceCargoOrderIds: ['38', '39', '40'],
      _workspaceCargoOrders: [{ client_id: '23', goods: [{ name: 'Лампа', quantity: 1 }] }],
    });
    expect(shipments[1]).not.toHaveProperty('_workspaceCargoOrderIds');
    expect(shipments[1]).not.toHaveProperty('_workspaceCargoOrders');
  });

  it('keeps invalid shipment rows on their own tabs and saves both when corrected', async () => {
    const { model, request } = await mountUnifiedForm();
    await screen.findByText('Карточек ДТ пока нет');
    await selectShipmentAction('Создать новую карточку ДТ');
    await selectShipmentAction('Создать новую карточку ДТ');
    await screen.findByRole('tab', { name: 'Новая карточка ДТ 2' });
    expect(model.form.getFieldValue('shipments')).toEqual([
      expect.objectContaining({ status: 'queue' }),
      expect.objectContaining({ status: 'queue' }),
    ]);
    await act(async () => {
      await expect(model.submit()).rejects.toBeDefined();
    });
    expect(httpRequests(request, 'transport_runs:create')).toHaveLength(0);
    fireEvent.click(screen.getByRole('tab', { name: 'Новая карточка ДТ 1' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'INV-10' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Новая карточка ДТ 2' }));
    const secondInvoice = await screen.findByRole('textbox');
    fireEvent.change(secondInvoice, { target: { value: 'INV-20' } });
    await model.submit();
    const create = httpRequests(request, 'transport_runs:create')[0];
    expect(create?.params).toMatchObject({ workspaceUnified: true });
    expect(create?.params?.updateAssociationValues).toContain('shipments');
    expect(create?.data).toMatchObject({
      shipments: [
        { invoice_number: 'INV-10', status: 'queue' },
        { invoice_number: 'INV-20', status: 'queue' },
      ],
    });
  });

  it('загружает все ТС с их карточками заранее и переключает готовые формы без новых запросов', async () => {
    const { request } = await mountUnifiedForm({ vehicles: true, editing: true });
    const fetched = () =>
      httpRequests(request, 'transport_runs:get')
        .map((config) => String(config.params?.filterByTk))
        .sort();
    await waitFor(() => expect(fetched()).toEqual(['10', '11', '12']));
    await screen.findByDisplayValue('INV-12');
    await screen.findByDisplayValue('INV-11');
    const original = await screen.findByDisplayValue('INV-10');
    fireEvent.change(original, { target: { value: 'МОЯ ПРАВКА' } });
    for (const id of ['12', '11', '10']) {
      fireEvent.click(screen.getByRole('tab', { name: 'AUTO-' + id }));
      const graph = within(screen.getByRole('region', { name: 'Связи процесса' }));
      await waitFor(() =>
        expect(graph.getByRole('button', { name: 'AUTO-' + id })).toHaveAttribute('aria-pressed', 'true'),
      );
      expect(screen.getByRole('textbox')).toHaveValue(id === '10' ? 'МОЯ ПРАВКА' : 'INV-' + id);
    }
    expect(fetched()).toEqual(['10', '11', '12']);
    expect(screen.getByRole('textbox')).toBe(original);
  });

  async function openOwners() {
    fireEvent.click(await screen.findByRole('button', { name: 'Общая карточка ДТ' }));
    return screen.findByRole('group', { name: 'Общая карточка ДТ' });
  }

  it('открывает именно общую карточку у второго ТС без повторной загрузки и сохраняет незавершённый ввод', async () => {
    const { request } = await mountUnifiedForm({ vehicles: true, editing: true, sharedCard: true });
    const currentTab = (name: string) => screen.getByRole('tab', { name });
    const common = () => screen.getByRole('group', { name: 'Общая карточка ДТ' });
    const calls = () => httpRequests(request, 'transport_runs:get');
    await screen.findByDisplayValue('INV-11');
    await screen.findByDisplayValue('INV-12');
    await screen.findByDisplayValue('INV-10');
    expect(screen.queryByRole('button', { name: 'Общая карточка ДТ' })).toBeNull();
    fireEvent.click(currentTab('Карточка №2'));
    await openOwners();
    expect(within(common()).getByText('AUTO-10')).toHaveAttribute('aria-current', 'true');
    expect(within(common()).queryByText('AUTO-12')).toBeNull();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'МОЯ ПРАВКА' } });
    fireEvent.click(within(common()).getByText('AUTO-11'));
    expect(currentTab('AUTO-11')).toHaveAttribute('aria-selected', 'true');
    expect(currentTab('Карточка №2')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox')).toHaveValue('МОЯ ПРАВКА');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ИЗ ВТОРОГО ТС' } });
    fireEvent.click(within(await openOwners()).getByText('AUTO-10'));
    expect(screen.getByRole('textbox')).toHaveValue('ИЗ ВТОРОГО ТС');
    expect(calls()).toHaveLength(3);
  });

  it('сохраняет общую ДТ один раз при создании двух ТС и оставляет обе привязки', async () => {
    const { request } = await mountUnifiedForm({ vehicles: true });
    async function attach() {
      await selectShipmentAction('Привязать существующую');
      const dialog = await screen.findByRole('dialog');
      const row = await within(dialog).findByRole('row', { name: /INV-EXISTING/ });
      fireEvent.click(within(row).getByRole('checkbox'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
      await screen.findByRole('tab', { name: /^Новая привязка · / });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
    await attach();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Сначала' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить ТС' }));
    const graph = within(screen.getByRole('region', { name: 'Связи процесса' }));
    await graph.findByRole('button', { name: 'Новое ТС 2' });
    await attach();
    await waitFor(() => expect(graph.getAllByRole('button', { name: /^Новая привязка · / })).toHaveLength(1));
    expect(graph.getByRole('button', { name: /^Новая привязка · / })).toHaveTextContent('Общая');
    expect(screen.getByRole('textbox')).toHaveValue('Сначала');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Итог' } });
    const save = screen.getByRole('button', { name: 'Сохранить ТС' });
    expect(screen.getByRole('navigation', { name: 'Навигация по процессу' })).toContainElement(save);
    fireEvent.click(save);
    const create = () => httpRequests(request, 'transport_runs:create')[0];
    await waitFor(() => expect(create()).toBeDefined());
    expect(requestRows(create()?.data).map(submittedShipments)).toEqual([
      [{ id: '101', invoice_number: 'Итог' }],
      [{ id: '101' }],
    ]);
  });

  it('не отправляет старый инвойс повторно после сохранения с соседнего ТС', async () => {
    const { request } = await mountUnifiedForm({ vehicles: true, editing: true, sharedCard: true });
    await screen.findByDisplayValue('INV-11');
    fireEvent.click(await screen.findByRole('tab', { name: 'Карточка №2' }));
    const peer = async (n: number) => within(await openOwners()).getByText('AUTO-' + n);
    const updates = () => httpRequests(request, 'transport_runs:update');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Первый' } });
    fireEvent.click(await peer(11));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Общий' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    await waitFor(() => expect(updates()).toHaveLength(1));
    await waitFor(() => expect(httpRequests(request, 'logistics_work_items:list').length).toBeGreaterThan(1));
    fireEvent.click(await peer(10));
    expect(screen.getByRole('textbox')).toHaveValue('Общий');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    await waitFor(() => expect(updates()).toHaveLength(2));
    expect(updates().map((config) => submittedShipments(config.data)[1])).toEqual([
      { id: '101', invoice_number: 'Общий' },
      { id: '101' },
    ]);
  });

  it('после разделения процесса показывает и сохраняет именно оставшееся ТС', async () => {
    const { request } = await mountUnifiedForm({ vehicles: true, editing: true, sharedCard: true });
    await screen.findByDisplayValue('INV-11');
    fireEvent.click(await screen.findByRole('tab', { name: 'Карточка №2' }));
    fireEvent.click(within(await openOwners()).getByText('AUTO-11'));
    fireEvent.click(screen.getByRole('button', { name: /Отвязать$/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отвязать' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Карточка №2' })).toHaveAttribute('title', 'Карточка №2 · ТС AUTO-10'),
    );
    expect(screen.getByRole('button', { name: 'Карточка №2' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: /AUTO-11/ })).toBeNull());
    expect(screen.getByRole('tab', { name: /AUTO-10/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Общая карточка ДТ' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Карточка №1' }));
    expect(screen.getByRole('textbox')).toHaveValue('INV-10');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Изменение' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    await waitFor(() =>
      expect(httpRequests(request, 'transport_runs:update').map((c) => c.params?.filterByTk)).toEqual(['11', '10']),
    );
  });

  it('сохраняет доступ к несохранённым правкам отделившегося ТС', async () => {
    const { request } = await mountUnifiedForm({ vehicles: true, editing: true, sharedCard: true });
    await screen.findByDisplayValue('INV-11');
    fireEvent.click(await screen.findByRole('tab', { name: /AUTO-11/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Своя правка' } });
    fireEvent.click(screen.getByRole('tab', { name: /AUTO-10/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Карточка №2' }));
    fireEvent.click(screen.getByRole('button', { name: /Отвязать$/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отвязать' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Карточка №2' })).toHaveAttribute('title', 'Карточка №2 · ТС AUTO-11'),
    );
    expect(screen.getByRole('button', { name: 'Карточка №2' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'AUTO-11 · вне процесса' }));
    expect(screen.getByText(/ТС больше не входит/)).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Своя правка');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    await waitFor(() => expect(screen.queryByRole('tab', { name: /AUTO-11/ })).toBeNull());
    const updates = httpRequests(request, 'transport_runs:update');
    expect(updates.map((config) => config.params?.filterByTk)).toEqual(['10', '11']);
    expect(submittedShipments(updates[1].data)[0]).toMatchObject({ id: '11', invoice_number: 'Своя правка' });
  });

  it('показывает связь из состава процесса ещё до загрузки формы второго ТС', async () => {
    let release: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await mountUnifiedForm({
      vehicles: true,
      editing: true,
      sharedCard: true,
      beforeVehicleRead: async (id) => {
        if (id === '11') await pending;
      },
    });
    await screen.findByRole('tab', { name: /AUTO-11/ });
    fireEvent.click(await screen.findByRole('tab', { name: 'Карточка №2' }));
    await openOwners();
    const peer = () => screen.getByRole('button', { name: 'Показать эту карточку · AUTO-11' });
    expect(peer()).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Пока загружается' } });
    release?.();
    await waitFor(() => expect(peer()).toBeEnabled());
    fireEvent.click(peer());
    expect(screen.getByRole('textbox')).toHaveValue('Пока загружается');
  });

  it('создаёт процесс с двумя ТС и их карточками только после проверки обоих черновиков', async () => {
    const { model, request, onClose } = await mountUnifiedForm({ vehicles: true });
    await screen.findByRole('button', { name: 'Добавить ТС' });
    await selectShipmentAction('Создать новую карточку ДТ');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить ТС' }));
    await screen.findByRole('tab', { name: 'Новое ТС 2' });
    await selectShipmentAction('Создать новую карточку ДТ');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'INV-SECOND' } });
    const section = requireModel(model.subModels?.grid?.subModels?.items?.[0], LogisticsWorkspaceVehicleSectionModel);
    await waitFor(() => expect(section.getUserModifiedFields().has('draft-2')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Новое ТС 1' })).toHaveAttribute('aria-selected', 'true'),
    );
    const creates = () => httpRequests(request, 'transport_runs:create');
    expect(creates()).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'INV-FIRST' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Новое ТС 2' }));
    expect(screen.getByRole('textbox')).toHaveValue('INV-SECOND');
    const filesSaved = vi.fn(() => model.resource.removeRequestHeader('X-Log-Company-Form-Documents'));
    model.resource.on('saved', filesSaved);
    model.resource.addRequestHeader('X-Log-Company-Form-Documents', 'first-file');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(creates()).toHaveLength(1);
    expect(filesSaved).toHaveBeenCalledOnce();
    expect(section.getUserModifiedFields().size).toBe(0);
    const runs = requestRows(creates()[0].data);
    expect(runs).toHaveLength(2);
    expect(runs[0]._workspaceRunDocuments).toEqual(['first-file']);
    expect(runs[1]).not.toHaveProperty('_workspaceRunDocuments');
    expect(runs).toMatchObject([
      { shipments: [{ invoice_number: 'INV-FIRST', status: 'queue' }] },
      { shipments: [{ invoice_number: 'INV-SECOND', status: 'queue' }] },
    ]);
  });

  it('передаёт связь с процессом через штатное создание ТС и возвращает ключ без закрытия страницы', async () => {
    const { request, onChange, onClose } = await mountUnifiedForm({ inline: true });
    const button = await screen.findByRole('button', { name: 'Сохранить ТС' });
    fireEvent.click(button);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ id: '10' }));
    expect(onClose).toHaveBeenCalledOnce();
    const create = httpRequests(request, 'transport_runs:create')[0];
    expect(create?.params).toMatchObject({ workspaceUnified: true, workspaceJoinRunId: '301' });
    expect(create?.params?.filterByTk).toBeUndefined();
    expect(httpRequests(request, 'transport_runs:update')).toHaveLength(0);
  });

  it.each([false, true])('submits the current shipment tabs through the toolbar (editing=%s)', async (editing) => {
    const { model, request } = await mountUnifiedForm({ editing, restricted: true });
    await selectShipmentAction('Привязать существующую');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(await within(dialog).findByRole('row', { name: editing ? /INV-THIRD/ : /INV-EXISTING/ })).getByRole(
        'checkbox',
      ),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    await screen.findByRole('tab', { name: editing ? 'Новая привязка · INV-THIRD' : 'Новая привязка · INV-EXISTING' });
    for (const invoice of ['INV-NEW-1', 'INV-NEW-2', 'INV-NEW-3']) {
      await selectShipmentAction('Создать новую карточку ДТ');
      fireEvent.change(await screen.findByRole('textbox'), { target: { value: invoice } });
    }
    for (let index = editing ? 0 : 1; index < (editing ? 3 : 4); index++) {
      model.form.setFieldValue(['shipments', index, 'customs_warehouse'], { id: '99' });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    const action = editing ? 'transport_runs:update' : 'transport_runs:create';
    await waitFor(() => expect(httpRequests(request, action)).not.toHaveLength(0));
    const save = httpRequests(request, action)[0];
    const shipments = submittedShipments(save?.data);
    if (editing) expect(save?.data).toMatchObject({ _workspaceAttachedShipmentIds: ['103'] });
    expect(shipments).toEqual([
      ...(editing ? [{ id: '101' }, { id: '102' }] : []),
      { id: editing ? '103' : '101' },
      ...['INV-NEW-1', 'INV-NEW-2', 'INV-NEW-3'].map((invoice_number) =>
        expect.objectContaining({ invoice_number, status: 'queue' }),
      ),
    ]);
    expect(shipments.some((row) => 'customs_warehouse' in row)).toBe(false);
  });

  it('keeps fields in a collapsed section connected to the native run form', async () => {
    const { model } = await mountUnifiedForm({ withFold: true });
    await selectShipmentAction('Создать новую карточку ДТ');
    const section = await screen.findByRole('button', { name: /Инвойс и товары/ });
    expect(section).toHaveAttribute('aria-expanded', 'false');
    await act(async () => {
      await expect(model.submit()).rejects.toBeDefined();
    });
    fireEvent.click(section);
    const invoice = await screen.findByRole('textbox');
    fireEvent.change(invoice, { target: { value: 'INV-FOLD' } });
    fireEvent.click(section);
    expect(model.form.getFieldValue(['shipments', 0, 'invoice_number'])).toBe('INV-FOLD');
  });

  it.each(['manager', 'declarant'])(
    'excludes the other %s assignment from the native dropdown and restores cleared choices',
    async (employeeRole) => {
      const { model, request } = await mountUnifiedForm({ employeeRole });
      await waitFor(() => expect(screen.getAllByRole('combobox')).toHaveLength(2));
      const [main, additional] = screen.getAllByRole('combobox');
      const dropdown = () => document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
      act(() => model.form.setFieldValue(employeeRole, { id: '1', nickname: 'Первый' }));
      fireEvent.mouseDown(additional);
      await waitFor(() => expect(dropdown()).toHaveTextContent('Второй'));
      expect(dropdown()).not.toHaveTextContent('Первый');
      act(() => model.form.setFieldValue(employeeRole, null));
      await waitFor(() => expect(dropdown()).toHaveTextContent('Первый'));
      fireEvent.keyDown(additional, { key: 'Escape', code: 'Escape', keyCode: 27 });
      act(() =>
        model.form.setFieldValue(employeeRole + 's', [
          { id: '2', nickname: 'Второй' },
          { id: 3, nickname: 'Третий' },
        ]),
      );
      fireEvent.mouseDown(main);
      await waitFor(() => expect(dropdown()).toHaveTextContent('Первый'));
      expect(dropdown()).not.toHaveTextContent('Второй');
      expect(dropdown()).not.toHaveTextContent('Третий');
      const titles = employeeRole === 'manager' ? ['Менеджер', 'Декларант'] : ['Декларант'];
      const lookups = httpRequests(request, 'users:list');
      expect(lookups).toHaveLength(2);
      for (const { params } of lookups) {
        expect(JSON.parse(String(params?.filter)).$and).toContainEqual({ 'roles.title': { $in: titles } });
      }
    },
  );

  it('filters contracts by the importer of each shipment in the native selector', async () => {
    const { model, request } = await mountUnifiedForm({ withContract: true });
    await selectShipmentAction('Создать новую карточку ДТ');
    await selectShipmentAction('Создать новую карточку ДТ');
    const filters = () =>
      httpRequests(request, 'contracts:list').map((config) => JSON.parse(String(config.params?.filter)));
    function expectedFilter(importer: string | null) {
      return {
        $and: [
          {
            $and: [
              { importers: { id: { $eq: importer } } },
              { importers: { id: { $notEmpty: true } } },
              { is_active: { $isTruly: true } },
            ],
          },
        ],
      };
    }

    fireEvent.mouseDown(await screen.findByRole('combobox'));
    await waitFor(() => expect(filters()).toContainEqual(expectedFilter(null)));
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape', code: 'Escape', keyCode: 27 });
    act(() => {
      model.form.setFieldValue(['shipments', 0, 'company'], { id: '51' });
      model.form.setFieldValue(['shipments', 1, 'company'], { id: '52' });
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Новая карточка ДТ 1' }));
    fireEvent.mouseDown(await screen.findByRole('combobox'));
    await waitFor(() => expect(filters()).toContainEqual(expectedFilter('51')));
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape', code: 'Escape', keyCode: 27 });
    fireEvent.click(screen.getByRole('tab', { name: 'Новая карточка ДТ 2' }));
    fireEvent.mouseDown(await screen.findByRole('combobox'));
    await waitFor(() => expect(filters()).toContainEqual(expectedFilter('52')));
  });

  it.each([
    { scenario: 'as a link', invoice: undefined, expected: { id: '101' } },
    {
      scenario: 'with an intentional edit',
      invoice: 'INV-CHANGED',
      expected: { id: '101', invoice_number: 'INV-CHANGED' },
    },
  ])('saves an existing shipment in the native modal $scenario', async ({ invoice, expected }) => {
    const { model, request } = await mountUnifiedForm({ withContract: true });
    await selectShipmentAction('Привязать существующую');
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveClass('ant-modal');
    const row = await within(dialog).findByRole('row', { name: /INV-EXISTING/ });
    fireEvent.click(within(row).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    await screen.findByRole('tab', { name: 'Новая привязка · INV-EXISTING' });
    expect(model.form.getFieldValue(['shipments', 0])).toMatchObject({
      company: { id: '51' },
      contract_record: { id: '61' },
      manager_comment: 'Сохранённый комментарий',
    });
    if (invoice) fireEvent.change(await screen.findByRole('textbox'), { target: { value: invoice } });
    await model.submit();
    const create = httpRequests(request, 'transport_runs:create')[0];
    expect(submittedShipments(create?.data)).toEqual([expected]);
  });

  it('removes a draft from the toolbar without losing another shipment’s values', async () => {
    const { model, request } = await mountUnifiedForm();
    await selectShipmentAction('Создать новую карточку ДТ');
    await selectShipmentAction('Создать новую карточку ДТ');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'INV-REMAINING' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Новая карточка ДТ 1' }));
    fireEvent.click(screen.getByRole('button', { name: /Убрать черновик/ }));
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(await screen.findByRole('textbox')).toHaveValue('INV-REMAINING');
    await model.submit();
    const create = httpRequests(request, 'transport_runs:create')[0];
    expect(create?.data).toMatchObject({ shipments: [{ invoice_number: 'INV-REMAINING' }] });
  });

  it('сохраняет ввод при конфликте привязок ТС и не запрашивает повторную запись', async () => {
    const { model, request } = await mountUnifiedForm({
      editing: true,
      beforeVehicleUpdate: async () => {
        throw Object.assign(new Error('Связи ТС с карточками ДТ изменились.'), { response: { status: 409 } });
      },
    });
    const field = await screen.findByDisplayValue('INV-EXISTING');
    fireEvent.change(field, { target: { value: 'INV-UNSAVED' } });
    act(() => model.form.setFieldValue('registration_number_input', 'А123ВС'));
    await act(async () => {
      await expect(model.submit()).rejects.toBeDefined();
    });
    expect(httpRequests(request, 'transport_runs:update')).toHaveLength(1);
    expect(model.form.getFieldValue('registration_number_input')).toBe('А123ВС');
    expect(field).toHaveValue('INV-UNSAVED');
  });

  it('keeps the shipment on cancel and saves the unlink only after confirmation', async () => {
    const { model, request } = await mountUnifiedForm({ editing: true });
    await screen.findByRole('tab', { name: 'Карточка ДТ · INV-EXISTING' });
    const detach = screen.getByRole('button', { name: /Отвязать$/ });
    fireEvent.click(detach);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Отвязать карточку ДТ от ТС?')).toBeInTheDocument();
    expect(model.form.getFieldValue('_workspaceDetachedShipmentIds')).toBeUndefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.getByRole('tab', { name: 'Карточка ДТ · INV-EXISTING' })).toBeInTheDocument();
    expect(model.form.getFieldValue('_workspaceDetachedShipmentIds')).toBeUndefined();

    fireEvent.click(detach);
    const reopened = await screen.findByRole('dialog');
    fireEvent.click(within(reopened).getByRole('button', { name: 'Отвязать' }));
    await waitFor(() =>
      expect(screen.queryByRole('tab', { name: 'Карточка ДТ · INV-EXISTING' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('textbox')).toHaveValue('INV-KEEP');
    expect(httpRequests(request).some((config) => /:update|:remove/.test(String(config.url)))).toBe(false);
    await act(async () => {
      await model.submit();
    });
    const update = httpRequests(request, 'transport_runs:update')[0];
    expect(update?.params).toMatchObject({ workspaceUnified: true });
    expect(update?.data).toMatchObject({
      shipments: [{ id: '102' }],
      _workspaceAttachedShipmentIds: [],
      _workspaceDetachedShipmentIds: ['101'],
    });
    expect(model.form.getFieldValue('_workspaceDetachedShipmentIds')).toBeUndefined();
  });

  it('не возвращает старые правки ДТ после отвязки от последнего ТС и повторного выбора', async () => {
    const { request } = await mountUnifiedForm({ vehicles: true });
    async function attach() {
      await selectShipmentAction('Привязать существующую');
      const dialog = await screen.findByRole('dialog');
      const row = await within(dialog).findByRole('row', { name: /INV-EXISTING/ });
      fireEvent.click(within(row).getByRole('checkbox'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await screen.findByRole('textbox');
    }
    await attach();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Старая правка' } });
    fireEvent.click(screen.getByRole('button', { name: /Отвязать$/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отвязать' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Добавить ТС' }));
    await screen.findByRole('tab', { name: 'Новое ТС 2' });
    await attach();
    expect(screen.getByRole('textbox')).toHaveValue('INV-EXISTING');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    const create = () => httpRequests(request, 'transport_runs:create')[0];
    await waitFor(() => expect(submittedShipments(requestRows(create()?.data)[1])).toEqual([{ id: '101' }]));
  });

  it('блокирует ввод в карточке, пока сервер сохраняет данные ТС', async () => {
    let resume: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const beforeVehicleUpdate = vi.fn(() => pending);
    await mountUnifiedForm({ vehicles: true, editing: true, beforeVehicleUpdate });
    const field = await screen.findByDisplayValue('INV-10');
    fireEvent.change(field, { target: { value: 'INV-UPDATED' } });
    const save = screen.getByRole('button', { name: 'Сохранить ТС' });
    expect(screen.getByRole('navigation', { name: 'Навигация по процессу' })).toContainElement(save);
    fireEvent.click(save);
    try {
      await waitFor(() => expect(beforeVehicleUpdate).toHaveBeenCalledOnce());
      await waitFor(() => expect(field.closest<HTMLElement>('[aria-busy="true"]')?.inert).toBe(true));
      expect(save.closest<HTMLElement>('[aria-busy="true"]')?.inert).toBe(true);
    } finally {
      resume?.();
    }
    await waitFor(() => expect(screen.getByRole('textbox').closest('[aria-busy="true"]')).toBeNull());
  });

  it('после успешной записи и сбоя чтения повторяет только загрузку ТС без дублирования новой ДТ', async () => {
    let offline = false;
    const { request } = await mountUnifiedForm({
      vehicles: true,
      editing: true,
      beforeVehicleRead: async (id) => {
        if (offline && id === '10') throw new Error('Временно недоступно');
      },
    });
    const updates = () => httpRequests(request, 'transport_runs:update');
    await screen.findByDisplayValue('INV-10');
    await selectShipmentAction('Создать новую карточку ДТ');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'INV-NEW' } });
    offline = true;
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить ТС' }));
    const retry = await screen.findByRole('button', { name: 'Повторить загрузку' });
    expect(screen.queryByRole('button', { name: 'Сохранить ТС' })).toBeNull();
    expect(submittedShipments(updates()[0].data)[1]).toMatchObject({ invoice_number: 'INV-NEW' });
    offline = false;
    fireEvent.click(retry);
    await screen.findByRole('button', { name: 'Сохранить ТС' });
    expect(screen.getByRole('textbox')).toHaveValue('INV-10');
    expect(updates()).toHaveLength(1);
  });
});
