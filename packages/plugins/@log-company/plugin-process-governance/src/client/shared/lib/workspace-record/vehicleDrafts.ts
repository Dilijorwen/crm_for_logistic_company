/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import type { SingleRecordResource } from '@nocobase/flow-engine';
import type { CreateFormModel } from '@nocobase/client';
import type { SharedShipmentEdits } from './sharedShipmentEdits';

interface VehicleDraft {
  model: Pick<CreateFormModel, 'submit' | 'getUserModifiedFields'>;
  resource: SingleRecordResource;
}

export interface VehicleDraftGroup {
  edits: SharedShipmentEdits;
  keys: string[];
  forms: Map<string, VehicleDraft>;
  select(key: string): void;
  saving: boolean;
  onSavingChange?(saving: boolean): void;
}

export function vehicleDocumentTokens(resource: SingleRecordResource) {
  const header = resource.getRequestOptions().headers?.['X-Log-Company-Form-Documents'];
  return header ? String(header).split(',') : undefined;
}

export const vehicleFormGroups = new WeakMap<SingleRecordResource, VehicleDraftGroup>();

export function bindVehicleForm(group: VehicleDraftGroup, key: string, draft: VehicleDraft) {
  group.forms.set(key, draft);
  vehicleFormGroups.set(draft.resource, group);
  return () => {
    group.forms.delete(key);
    vehicleFormGroups.delete(draft.resource);
  };
}
