/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { BlockModel, CreateFormModel, EditFormModel } from '@nocobase/client';
import { SingleRecordResource, type FlowModel } from '@nocobase/flow-engine';
import React from 'react';
import {
  getCollectionName,
  getFlowModelPopupCollectionMode,
  getProcessBlockModelContext,
  VehicleDocuments,
} from '@log-company/plugin-process-governance/client';
import { documentRecordId, isDocumentFormResource } from '../../../../contracts/processDocuments';
import { ProcessDocumentsBlock } from '../ui/ProcessDocumentsBlock';
import { ShipmentWithOrders } from '../ui/ShipmentWithOrders';
import {
  WorkspaceShipmentDraftUpload,
  type DocumentFormBinding,
  type ShipmentDocumentDraftBinding,
} from '../ui/FormFolderUpload';

function tabUid(model: FlowModel): unknown {
  for (let parent = model.parent; parent; parent = parent.parent) {
    if (parent.subKey === 'tabs' && parent.uid) return parent.uid;
  }
  return model.context.view?.inputArgs?.tabUid;
}

export class ProcessDocumentsBlockModel extends BlockModel {
  private get workspaceArgs() {
    const view: { type?: string; inputArgs?: Record<string, unknown> } | undefined = this.context.view;
    return view?.type === 'block' ? view.inputArgs : undefined;
  }

  private get documentSourceKey() {
    const source = this.context.view?.inputArgs?.dataSourceKey;
    return typeof source === 'string' ? source : this.context.collection?.dataSourceKey ?? 'main';
  }

  private get orderShipmentId() {
    if (this.documentSourceKey !== 'main') return;
    const workspace = this.workspaceArgs;
    if (workspace)
      return workspace.workspaceShipmentDraft ? undefined : documentRecordId(workspace.workspaceShipmentId);
    if (this.uid !== 'lcwspagedocs') return;
    const context = getProcessBlockModelContext(this, this.context);
    if (
      getCollectionName(context.collection) !== 'shipments' ||
      getFlowModelPopupCollectionMode(this, 'shipments') === 'create'
    )
      return;
    return documentRecordId(context.filterByTk ?? context.record?.id);
  }

  render() {
    const documents = super.render();
    if (this.workspaceArgs?.collectionName === 'transport_runs')
      return <VehicleDocuments>{documents}</VehicleDocuments>;
    const shipmentId = this.orderShipmentId;
    return shipmentId ? <ShipmentWithOrders shipmentId={shipmentId}>{documents}</ShipmentWithOrders> : documents;
  }

  renderComponent() {
    const inputArgs = this.context.view?.inputArgs;
    const workspace = this.workspaceArgs;
    const dataSourceKey = this.documentSourceKey;
    const configuredMode = this.props?.folderMode;
    const draft = workspace?.workspaceShipmentDraft as ShipmentDocumentDraftBinding | undefined;
    if (draft) return <WorkspaceShipmentDraftUpload binding={draft} />;
    const scopedShipmentId = documentRecordId(workspace?.workspaceShipmentId);
    if (scopedShipmentId) {
      return (
        <ProcessDocumentsBlock
          shipmentId={scopedShipmentId}
          dataSourceKey={dataSourceKey}
          folderMode={configuredMode === 'view' ? 'view' : undefined}
        />
      );
    }

    const context = getProcessBlockModelContext(this, this.context);
    const runId = documentRecordId(inputArgs?.workspaceRunId);
    // The popup is opened on a grouped table row, while its native form saves the run itself.
    const runForm =
      runId && getCollectionName(context.collection) === 'logistics_work_items'
        ? this.findForm('transport_runs', runId)
        : undefined;
    const recordContext = runForm ? { ...context, collection: 'transport_runs', filterByTk: runId } : context;
    const collectionName = getCollectionName(recordContext.collection);
    const popupMode =
      typeof collectionName === 'string' ? getFlowModelPopupCollectionMode(this, collectionName) : undefined;
    const recordId =
      popupMode === 'create' ? undefined : documentRecordId(recordContext.filterByTk ?? recordContext.record?.id);
    const findForm = isDocumentFormResource(collectionName) ? () => this.findForm(collectionName, recordId) : undefined;
    const binding = runForm ?? findForm?.();
    const mode =
      configuredMode === 'view' || configuredMode === 'upload' ? configuredMode : binding ? 'upload' : undefined;
    const isNew =
      binding?.resource.isNewRecord ??
      ((collectionName !== 'shipments' || mode !== undefined) && popupMode === 'create');
    return (
      <ProcessDocumentsBlock
        modelContext={isNew ? { ...recordContext, record: null, filterByTk: undefined } : recordContext}
        dataSourceKey={dataSourceKey}
        getCollection={this.getCollection}
        canUpdateField={this.canUpdateField}
        folderMode={mode}
        findForm={findForm}
      />
    );
  }

  private findForm(collectionName: string, recordId?: string): DocumentFormBinding | undefined {
    function bind(model: unknown): DocumentFormBinding | undefined {
      if (!(model instanceof CreateFormModel || model instanceof EditFormModel)) return;
      const resource = model.context.resource;
      if (
        resource instanceof SingleRecordResource &&
        resource.getResourceName() === collectionName &&
        (resource.getDataSourceKey() || 'main') === 'main' &&
        (!recordId ||
          (!resource.isNewRecord &&
            documentRecordId(resource.getMeta('currentFilterByTk') ?? resource.getFilterByTk()) === recordId))
      ) {
        return { model, resource };
      }
    }

    // A form grid may expose an equivalent but freshly created view on each access.
    for (let parent = this.parent; parent; parent = parent.parent) {
      if (parent instanceof CreateFormModel || parent instanceof EditFormModel) return bind(parent);
    }

    // Blocks in the same grid can receive different view wrappers on a full-page edit screen.
    const siblings = this.parent?.subModels?.items;
    if (Array.isArray(siblings)) {
      // A reference block renders its target form in a separate engine.
      const forms = siblings
        .map((model) => bind(model.use === 'ReferenceBlockModel' ? model.subModels?.target : model))
        .filter((form): form is DocumentFormBinding => Boolean(form));
      if (forms.length) return forms.length === 1 ? forms[0] : undefined;
    }

    const view = this.context.view;
    if (!view) return;
    const ownTab = tabUid(this);
    const ownGrid = this.parent?.uid ?? this.parentId;
    const viewUid: unknown = view.inputArgs?.viewUid;
    const matches: DocumentFormBinding[] = [];
    // The engine only enumerates models in this window. A tab or grid may wrap its view in a new object.
    this.flowEngine.forEachModel((model) => {
      const form = bind(model);
      if (!form) return;
      const formView = model.context.view;
      const formTab = tabUid(model);
      const formViewUid: unknown = formView?.inputArgs?.viewUid;
      if (ownTab && formTab && ownTab !== formTab) return;
      if (viewUid && formViewUid && viewUid !== formViewUid) return;
      const sameView = formView === view || (view.inputArgs && formView?.inputArgs === view.inputArgs);
      const sameLocation =
        (ownTab && ownTab === formTab) ||
        (ownGrid && ownGrid === (model.parent?.uid ?? model.parentId)) ||
        (!ownTab && !formTab && typeof viewUid === 'string' && viewUid !== '' && viewUid === formViewUid);
      if (sameView || (recordId && sameLocation)) matches.push(form);
    });
    return matches.length === 1 ? matches[0] : undefined;
  }

  private getCollection = (name: string, dataSourceKey: string) =>
    this.context.dataSourceManager?.getCollection(dataSourceKey, name);

  private canUpdateField = (collection: string, field: string, dataSourceKey: string) =>
    this.context.aclCheck({
      dataSourceKey,
      resourceName: collection,
      actionName: 'update',
      fields: [field],
      allowedActions: null,
    });
}

ProcessDocumentsBlockModel.define({
  label: 'Документы',
  sort: 547,
});

ProcessDocumentsBlockModel.registerFlow({
  key: 'documentFolderSettings',
  title: 'Режим документов',
  steps: {
    folder: {
      title: 'Режим',
      uiSchema: {
        mode: {
          type: 'string',
          title: 'Режим',
          'x-decorator': 'FormItem',
          'x-component': 'Select',
          'x-component-props': { allowClear: true },
          enum: [
            { value: 'view', label: 'Просмотр' },
            { value: 'upload', label: 'Загрузка' },
          ],
        },
      },
      defaultParams: (ctx) => ({
        mode: ctx.model.props.folderMode,
      }),
      handler(ctx, params) {
        ctx.model.setProps('folderMode', params.mode);
      },
    },
  },
});
