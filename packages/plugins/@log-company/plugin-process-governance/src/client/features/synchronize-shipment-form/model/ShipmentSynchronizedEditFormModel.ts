/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { EditFormModel, type ResourceSettingsInitParams } from '@nocobase/client';
import {
  type FlowEngine,
  type FlowModelContext,
  MultiRecordResource,
  SingleRecordResource,
} from '@nocobase/flow-engine';
import { LOGISTICS_COLLECTIONS } from '../../../../shared/logistics';
import { WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD } from '../../../../shared/workspace';
import { configureUnifiedShipmentSave } from './unifiedShipmentSave';
import { LOGISTICS_RECORDS_CHANGED, vehicleDocumentTokens, vehicleFormGroups } from '../../../shared/lib';

interface DirtyFormModel {
  resetUserModifiedFields?: () => void;
}

interface ShipmentConsumerRefreshResult {
  refreshed: number;
  errors: unknown[];
}

interface CollectionBlockLike {
  getUserModifiedFields?(): ReadonlySet<string>;
  context: {
    resource?: unknown;
  };
  getResourceSettingsInitParams: () => ResourceSettingsInitParams;
}

function isCollectionBlockLike(model: unknown): model is CollectionBlockLike {
  if (model === null || typeof model !== 'object') {
    return false;
  }
  const candidate = model as Partial<CollectionBlockLike>;
  return typeof candidate.getResourceSettingsInitParams === 'function' && candidate.context !== undefined;
}

function isShipmentConsumer(model: CollectionBlockLike): boolean {
  const settings = model.getResourceSettingsInitParams();
  return (
    settings?.collectionName === LOGISTICS_COLLECTIONS.runs ||
    settings?.collectionName === LOGISTICS_COLLECTIONS.workItems ||
    settings?.associationName === `${LOGISTICS_COLLECTIONS.runs}.${LOGISTICS_COLLECTIONS.shipments}`
  );
}

export async function refreshShipmentConsumers(
  sourceEngine: FlowEngine,
  excludedResource?: SingleRecordResource,
): Promise<ShipmentConsumerRefreshResult> {
  const resources = new Set<SingleRecordResource | MultiRecordResource>();
  const visitedEngines = new Set<FlowEngine>();
  let engine: FlowEngine | undefined = sourceEngine;

  function canRefresh(resource: SingleRecordResource, model: Pick<CollectionBlockLike, 'getUserModifiedFields'>) {
    return (
      resource !== excludedResource &&
      !resource.isNewRecord &&
      resource.getFilterByTk() &&
      !model.getUserModifiedFields?.().size &&
      !vehicleDocumentTokens(resource)
    );
  }

  // Vehicles can share a declaration even when their scoped engines are siblings.
  if (excludedResource) {
    vehicleFormGroups.get(excludedResource)?.forms.forEach(({ resource, model }) => {
      if (canRefresh(resource, model)) resources.add(resource);
    });
  }

  while (engine && !visitedEngines.has(engine)) {
    visitedEngines.add(engine);
    engine.forEachModel((model) => {
      if (!isCollectionBlockLike(model) || !isShipmentConsumer(model)) {
        return;
      }
      const resource = model.context.resource;
      if (resource instanceof SingleRecordResource) {
        if (!canRefresh(resource, model)) return;
      } else if (!(resource instanceof MultiRecordResource)) return;
      if (model.getResourceSettingsInitParams().associationName && !resource.getSourceId()) return;
      resources.add(resource);
    });
    engine = engine.previousEngine;
  }

  const results = await Promise.allSettled(Array.from(resources, (resource) => resource.refresh()));
  for (const emitter of new Set(Array.from(visitedEngines, (current) => current.emitter))) {
    emitter.emit(LOGISTICS_RECORDS_CHANGED);
  }
  return {
    refreshed: results.filter((result) => result.status === 'fulfilled').length,
    errors: results
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) => result.reason),
  };
}

export async function synchronizeSavedShipment(
  formModel: DirtyFormModel,
  sourceEngine: FlowEngine,
  excludedResource?: SingleRecordResource,
): Promise<ShipmentConsumerRefreshResult> {
  formModel.resetUserModifiedFields?.();
  return refreshShipmentConsumers(sourceEngine, excludedResource);
}

export function bindShipmentSaveLifecycle(
  resource: SingleRecordResource,
  formModel: DirtyFormModel,
  sourceEngine: FlowEngine,
): void {
  const save = resource.save.bind(resource);
  const refresh = resource.refresh.bind(resource);
  let synchronizationPending = false;

  resource.save = async (data, options): Promise<void> => {
    await save(data, options);
    synchronizationPending = true;
  };

  resource.refresh = async (): Promise<void> => {
    const shouldSynchronize = synchronizationPending;
    if (shouldSynchronize) {
      synchronizationPending = false;
    }

    try {
      await refresh();
    } catch (error) {
      if (shouldSynchronize) {
        synchronizationPending = true;
      }
      throw error;
    }

    if (!shouldSynchronize) {
      return;
    }

    const refreshResult = await synchronizeSavedShipment(formModel, sourceEngine, resource);
    if (refreshResult.errors.length > 0) {
      console.warn('Не удалось обновить связанные блоки ТС после сохранения карточки ДТ.', refreshResult.errors);
    }
  };
}

export class ShipmentSynchronizedEditFormModel extends EditFormModel {
  createResource(
    context: FlowModelContext,
    params: ResourceSettingsInitParams,
  ): SingleRecordResource | MultiRecordResource {
    const resource = super.createResource(context, params);
    if (
      (params.collectionName !== LOGISTICS_COLLECTIONS.shipments &&
        params.collectionName !== LOGISTICS_COLLECTIONS.runs) ||
      !(resource instanceof SingleRecordResource)
    ) {
      return resource;
    }

    if (this.props.workspaceUnified) {
      configureUnifiedShipmentSave(resource);
      resource.on('saved', () => this.form?.setFieldValue(WORKSPACE_DETACHED_SHIPMENT_IDS_FIELD, undefined));
    }
    bindShipmentSaveLifecycle(resource, this as unknown as DirtyFormModel, this.flowEngine);

    return resource;
  }
}

// EditFormModel's module registers its metadata; FlowModel does not inherit it for replacement classes.
const editFormMeta = EditFormModel.meta;
if (!editFormMeta) {
  throw new Error('EditFormModel metadata is not registered');
}
ShipmentSynchronizedEditFormModel.define(editFormMeta);
