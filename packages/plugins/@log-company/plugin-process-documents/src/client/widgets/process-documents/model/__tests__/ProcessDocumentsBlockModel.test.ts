/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type React from 'react';
import { CreateFormModel, EditFormModel } from '@nocobase/client';
import { SingleRecordResource } from '@nocobase/flow-engine';
import { describe, expect, it, vi } from 'vitest';

const { define } = vi.hoisted(() => ({ define: vi.fn() }));

vi.mock('@nocobase/client', () => {
  class BlockModel {
    context: unknown;
    render() {
      return { type: 'document-card', props: {} };
    }
  }
  Object.assign(BlockModel, { define, registerFlow: vi.fn() });
  return { BlockModel, CreateFormModel: class {}, EditFormModel: class {} };
});

vi.mock('@log-company/plugin-process-governance/client', async () => {
  return {
    VehicleDocuments: () => null,
    ...(await import(
      '../../../../../../../plugin-process-governance/src/client/shared/lib/process-context/blockModelContext'
    )),
    ...(await import(
      '../../../../../../../plugin-process-governance/src/client/shared/lib/process-context/getFlowModelPopupCollectionMode'
    )),
    ...(await import(
      '../../../../../../../plugin-process-governance/src/client/shared/lib/process-context/recordContext'
    )),
  };
});

vi.mock('../../ui/ProcessDocumentsBlock', () => ({
  ProcessDocumentsBlock: () => null,
}));

vi.mock('../../ui/FormFolderUpload', () => ({ WorkspaceShipmentDraftUpload: () => null }));

import { ProcessDocumentsBlockModel } from '../ProcessDocumentsBlockModel';

interface DocumentsElementProps {
  children?: React.ReactElement<DocumentsElementProps>;
  folderMode?: 'view' | 'upload';
  shipmentId?: string | number;
  findForm: () => { model: unknown; resource: SingleRecordResource } | undefined;
  modelContext: {
    collection?: unknown;
    record?: Record<string, unknown> | null;
    filterByTk?: unknown;
    params?: Record<string, unknown>;
    model?: unknown;
  };
}

function renderModel(
  context: unknown,
  options?: { parent?: unknown; props?: object; models?: unknown[] },
): DocumentsElementProps {
  const instance = Object.assign(new ProcessDocumentsBlockModel({ use: 'ProcessDocumentsBlockModel' }), {
    context,
    parent: options?.parent,
    props: options?.props,
    flowEngine: { forEachModel: (callback: (model: unknown) => void) => options?.models?.forEach(callback) },
  });
  return (instance.renderComponent() as React.ReactElement<DocumentsElementProps>).props;
}

function form(collection: string, create: boolean, view?: unknown, recordId: string | number = '24', parent?: unknown) {
  const resource = Object.assign(Object.create(SingleRecordResource.prototype), {
    getResourceName: () => collection,
    getDataSourceKey: () => 'main',
    getMeta: () => undefined,
    getFilterByTk: () => (create ? undefined : recordId),
    isNewRecord: create,
  });
  return Object.assign(
    create ? new CreateFormModel({ use: 'CreateFormModel' }) : new EditFormModel({ use: 'EditFormModel' }),
    {
      context: { resource, view },
      parent,
    },
  );
}

describe('ProcessDocumentsBlockModel', () => {
  it('registers a readable Russian label without a translation key', () => {
    expect(define).toHaveBeenCalledWith({
      label: 'Документы',
      sort: 547,
    });
  });

  it('uses the current shipment popup arguments instead of the outer run context', () => {
    const props = renderModel({
      collection: { name: 'transport_runs' },
      filterByTk: 'run-17',
      view: { inputArgs: { collectionName: 'shipments', filterByTk: 'shipment-42' } },
    });

    expect(props.modelContext).toMatchObject({
      collection: 'shipments',
      filterByTk: 'shipment-42',
    });
  });

  it('opens the saved shipment in a run tab without binding to the run form', () => {
    const props = renderModel(
      {
        collection: 'transport_runs',
        filterByTk: 'run-17',
        view: {
          type: 'block',
          inputArgs: { collectionName: 'shipments', filterByTk: '42', workspaceShipmentId: '42' },
        },
      },
      { props: { folderMode: 'upload' } },
    );

    expect(props.shipmentId).toBe('42');
    expect(props.findForm).toBeUndefined();
  });

  it('размещает заказы рядом с карточкой документов только у сохранённой поставки основного источника', () => {
    const inputArgs = { workspaceShipmentId: '42', dataSourceKey: 'main' };
    const documents = Object.assign(new ProcessDocumentsBlockModel({ use: 'ProcessDocumentsBlockModel' }), {
      context: { view: { type: 'block', inputArgs } },
    });
    const block = documents.render() as React.ReactElement<DocumentsElementProps>;
    expect(block.props.shipmentId).toBe('42');
    expect(block.props.children?.type).toBe('document-card');
    inputArgs.dataSourceKey = 'other';
    expect(documents.render().type).toBe('document-card');
    inputArgs.dataSourceKey = 'main';
    inputArgs.workspaceShipmentId = '';
    expect(documents.render().type).toBe('document-card');
  });

  it('откладывает документы ТС в фоновой вкладке редактора', () => {
    const documents = Object.assign(new ProcessDocumentsBlockModel({ use: 'ProcessDocumentsBlockModel' }), {
      context: { view: { type: 'block', inputArgs: { collectionName: 'transport_runs', workspaceRunId: '24' } } },
    });
    const panel = documents.render() as React.ReactElement<DocumentsElementProps>;
    expect(panel.props.children?.type).toBe('document-card');
  });

  it('uses the run form and run ID rather than the composite key of the workspace row', () => {
    const owner = form('transport_runs', false);
    const props = renderModel(
      {
        view: { inputArgs: { collectionName: 'logistics_work_items', filterByTk: '24:42', workspaceRunId: '24' } },
      },
      { parent: { parent: owner }, props: { folderMode: 'upload' } },
    );

    expect(props.modelContext).toMatchObject({ collection: 'transport_runs', filterByTk: '24' });
    expect(props.findForm()?.model).toBe(owner);
  });

  it('ignores the outer record in a new permit form', () => {
    const props = renderModel({
      collection: { name: 'our_companies' },
      record: { id: '10' },
      filterByTk: '10',
      view: { inputArgs: { collectionName: 'permit_documents' } },
    });
    expect(props.modelContext).toMatchObject({
      collection: 'permit_documents',
      record: null,
      filterByTk: undefined,
    });
  });

  it.each(['transport_runs', 'shipments', 'contracts', 'permit_documents', 'our_companies'])(
    'uses the draft uploader in a new %s form even when the grid recreates its view context',
    (collectionName) => {
      const owner = form(collectionName, true, { inputArgs: { collectionName } });
      const props = renderModel(
        { collection: 'shipments', record: { id: '61' }, view: { inputArgs: { collectionName } } },
        { parent: { parent: owner } },
      );
      expect(props.folderMode).toBe('upload');
      expect(props.modelContext.record).toBeNull();
      expect(props.findForm()?.model).toBe(owner);
    },
  );

  it('binds a neighboring edit form for the current collection but keeps explicit view mode', () => {
    const view = { inputArgs: { collectionName: 'contracts', filterByTk: '24' } };
    const own = form('contracts', false, view);
    const other = form('our_companies', false, view);
    const context = { view };
    const props = renderModel(context, { models: [other, own] });
    expect(props.folderMode).toBe('upload');
    expect(props.findForm()?.model).toBe(own);
    expect(renderModel(context, { models: [own], props: { folderMode: 'view' } }).folderMode).toBe('view');
  });

  it('finds the neighboring permit form with a separate copy of the popup context', () => {
    const args = { viewUid: 'edit-permit', collectionName: 'permit_documents', filterByTk: '24' };
    const parent = { uid: 'permit-grid', parent: { uid: 'edit-tab', subKey: 'tabs' } };
    const owner = form('permit_documents', false, { type: 'embed', inputArgs: { ...args } }, '24', parent);
    const props = renderModel(
      { view: { type: 'embed', inputArgs: { ...args, filterByTk: 24 } } },
      { parent, models: [owner] },
    );
    expect(props.findForm()?.model).toBe(owner);
    expect(props.folderMode).toBe('upload');
  });

  it.each([true, false])(
    'finds the permit edit form next to the upload block on a full page (listed: %s)',
    (listed) => {
      const args = { collectionName: 'permit_documents', filterByTk: '24' };
      const grid = { uid: 'permit-page-grid', subModels: { items: [] as unknown[] } };
      const owner = form(
        'permit_documents',
        false,
        { type: 'embed', inputArgs: { ...args, viewUid: 'form' } },
        '24',
        grid,
      );
      grid.subModels.items.push(owner);
      const props = renderModel(
        { view: { type: 'embed', inputArgs: { ...args, viewUid: 'documents' } } },
        { parent: grid, models: listed ? [owner] : [] },
      );

      expect(props.findForm()?.model).toBe(owner);
      expect(props.folderMode).toBe('upload');
    },
  );

  it('uses the active edit form rendered by a neighboring reference block', () => {
    const args = { collectionName: 'permit_documents', filterByTk: '24' };
    const grid = { uid: 'permit-page-grid', subModels: { items: [] as unknown[] } };
    const reference = {
      use: 'ReferenceBlockModel',
      parent: grid,
      subModels: { target: undefined as ReturnType<typeof form> | undefined },
    };
    grid.subModels.items.push(reference);
    const props = renderModel(
      { view: { type: 'embed', inputArgs: { ...args, viewUid: 'documents' } } },
      { parent: grid, models: [reference], props: { folderMode: 'upload' } },
    );

    expect(props.findForm()).toBeUndefined();
    const owner = form(
      'permit_documents',
      false,
      { type: 'embed', inputArgs: { ...args, viewUid: 'referenced-form' } },
      24,
      reference,
    );
    reference.subModels.target = owner;
    expect(props.findForm()).toEqual({ model: owner, resource: owner.context.resource });
    expect(renderModel({ view: { inputArgs: args } }, { parent: grid }).folderMode).toBe('upload');

    reference.subModels.target = form('permit_documents', false, owner.context.view, 25, reference);
    expect(props.findForm()).toBeUndefined();
  });

  it('refuses to choose between two forms in the same grid when only one is listed by the current engine', () => {
    const view = { type: 'embed', inputArgs: { collectionName: 'permit_documents', filterByTk: '24' } };
    const grid = { uid: 'permit-page-grid', subModels: { items: [] as unknown[] } };
    const first = form('permit_documents', false, view, '24', grid);
    const second = form('permit_documents', false, view, '24', grid);
    grid.subModels.items.push(first, second);

    const props = renderModel({ view }, { parent: grid, models: [first] });
    expect(props.findForm()).toBeUndefined();
  });

  it('refuses to choose between a native form and a referenced form in the same grid', () => {
    const view = { type: 'embed', inputArgs: { collectionName: 'permit_documents', filterByTk: '24' } };
    const grid = { uid: 'permit-page-grid', subModels: { items: [] as unknown[] } };
    const native = form('permit_documents', false, view, '24', grid);
    const reference = {
      use: 'ReferenceBlockModel',
      parent: grid,
      subModels: { target: form('permit_documents', false, view) },
    };
    grid.subModels.items.push(native, reference);

    expect(renderModel({ view }, { parent: grid, models: [native, reference] }).findForm()).toBeUndefined();
  });

  it('never binds a different record, a creation form or a form in another tab', () => {
    const view = {
      type: 'embed',
      inputArgs: { viewUid: 'edit-permit', collectionName: 'permit_documents', filterByTk: '24' },
    };
    const parent = { uid: 'permit-grid', parent: { uid: 'edit-tab', subKey: 'tabs' } };
    const otherParent = { uid: 'other-grid', parent: { uid: 'other-tab', subKey: 'tabs' } };
    const wrongRow = form('permit_documents', false, view, '25', parent);
    const wrongTab = form('permit_documents', false, view, '24', otherParent);
    const creation = form('permit_documents', true, view, '24', parent);
    for (const candidate of [wrongRow, wrongTab, creation]) {
      expect(renderModel({ view }, { parent, models: [candidate] }).findForm()).toBeUndefined();
    }
  });

  it('does not choose between two forms editing the same record in the same tab', () => {
    const args = { viewUid: 'edit-permit', collectionName: 'permit_documents', filterByTk: '24' };
    const parent = { uid: 'permit-grid', parent: { uid: 'edit-tab', subKey: 'tabs' } };
    const exact = form('permit_documents', false, { inputArgs: args }, '24', parent);
    const copied = form('permit_documents', false, { inputArgs: { ...args } }, '24', parent);
    expect(renderModel({ view: { inputArgs: args } }, { parent, models: [exact, copied] }).findForm()).toBeUndefined();
  });
});
