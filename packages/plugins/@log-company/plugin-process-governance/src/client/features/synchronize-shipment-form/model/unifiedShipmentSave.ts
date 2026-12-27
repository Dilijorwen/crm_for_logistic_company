/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to https://www.nocobase.com/agreement.
 */

import type { SingleRecordResource } from '@nocobase/flow-engine';
import { vehicleDocumentTokens, vehicleFormGroups } from '../../../shared/lib';
import { cloneDeep, isEqual } from 'lodash';
import { WORKSPACE_ATTACHED_SHIPMENT_IDS_FIELD } from '../../../../shared/workspace';

type ShipmentRow = Record<string, unknown> & { id?: string | number };
const selectedByResource = new WeakMap<SingleRecordResource, Map<string, ShipmentRow>>();
// A sibling with unsaved edits cannot be refreshed. Rebase its comparison until NocoBase replaces the record.
const savedFields = new WeakMap<ShipmentRow, ShipmentRow>();

const pendingSelection = new WeakSet<SingleRecordResource>();
const editingOrders = new WeakMap<SingleRecordResource, Set<string>>();

export function setCargoEditing(resource: SingleRecordResource, key: string, editing: boolean) {
  const pending = editingOrders.get(resource) ?? new Set<string>();
  if (editing) pending.add(key);
  else pending.delete(key);
  editingOrders.set(resource, pending);
}

export function setShipmentSelectionPending(resource: SingleRecordResource, pending: boolean): void {
  if (pending) pendingSelection.add(resource);
  else pendingSelection.delete(resource);
}

export function rememberSelectedShipments(
  resource: SingleRecordResource,
  current: ShipmentRow[] | undefined,
  selected: ShipmentRow[],
) {
  const knownIds = new Set((current ?? []).flatMap(({ id }) => (id == null ? [] : [String(id)])));
  const originals = selectedByResource.get(resource) ?? new Map<string, ShipmentRow>();
  for (const row of selected) {
    if (row.id != null && !knownIds.has(String(row.id))) originals.set(String(row.id), cloneDeep(row));
  }
  selectedByResource.set(resource, originals);
}

function shipmentOriginals(resource: SingleRecordResource) {
  const originals = new Map<string, ShipmentRow>(selectedByResource.get(resource));
  const stored: ShipmentRow[] | undefined = resource.getData()?.shipments;
  for (const row of stored ?? []) {
    if (row.id != null) originals.set(String(row.id), row);
  }
  return originals;
}

function prepareVehicle(resource: SingleRecordResource, data: Record<string, unknown>) {
  if (pendingSelection.has(resource)) throw new Error('Дождитесь загрузки выбранных карточек ДТ.');
  if (editingOrders.get(resource)?.size)
    throw new Error('Добавьте заказ карго к карточке ДТ или отмените ввод заказа.');
  if (!Array.isArray(data?.shipments)) return data;
  const originals = shipmentOriginals(resource);
  const shipments = (data.shipments as ShipmentRow[]).map((row) => {
    if (row?.id == null) return row;
    const { id, __is_stored__, __is_new__, ...fields } = row;
    const original = originals.get(String(id));
    if (!original) return row;
    const baseline = { ...original, ...savedFields.get(original) };
    const edits = Object.entries(fields).filter(
      ([field, value]) => value !== undefined && !isEqual(value, baseline[field]),
    );
    return { id, ...Object.fromEntries(edits) };
  });
  if (resource.isNewRecord) return { ...data, shipments };
  const selected = selectedByResource.get(resource);
  const added = shipments.flatMap((row) => (row?.id != null && selected?.has(String(row.id)) ? [String(row.id)] : []));
  return { ...data, shipments, [WORKSPACE_ATTACHED_SHIPMENT_IDS_FIELD]: added };
}

type VehicleRow = { shipments?: ShipmentRow[] };

function mergeSharedEdits(rows: VehicleRow[]) {
  const writes = new Map<string, ShipmentRow>();
  for (const row of rows) {
    if (!Array.isArray(row.shipments)) continue;
    row.shipments = row.shipments.map((card) => {
      if (card?.id == null) return card;
      const { id, ...fields } = card;
      const previous = writes.get(String(id));
      if (!previous) {
        writes.set(String(id), card);
        return card;
      }
      for (const [field, value] of Object.entries(fields)) {
        if (Object.prototype.hasOwnProperty.call(previous, field) && !isEqual(previous[field], value)) {
          throw new Error('В разных ТС указаны разные значения для одной карточки ДТ. Проверьте общую карточку.');
        }
        previous[field] = value;
      }
      return { id };
    });
  }
}

function confirmSharedEdits(resource: SingleRecordResource, data: VehicleRow | VehicleRow[]) {
  const group = vehicleFormGroups.get(resource);
  if (!group || !data) return;
  const cards = (Array.isArray(data) ? data : [data]).flatMap((run) => run.shipments ?? []);
  const originals = [...group.forms.values()].map((form) => shipmentOriginals(form.resource));
  for (const card of cards) {
    if (card?.id == null || Object.keys(card).length === 1) continue;
    group.edits.saved(card);
    for (const index of originals) {
      const original = index.get(String(card.id));
      if (original) savedFields.set(original, { ...savedFields.get(original), ...cloneDeep(card) });
    }
  }
}

export function configureUnifiedShipmentSave(resource: SingleRecordResource, joinRunId?: string) {
  resource.setSaveActionOptions({
    params: { workspaceUnified: true, ...(joinRunId ? { workspaceJoinRunId: joinRunId } : {}) },
  });
  const save = resource.save.bind(resource);
  resource.save = async (data, options) => {
    const group = vehicleFormGroups.get(resource);
    if (!group) return save(prepareVehicle(resource, data), options);
    if (group.saving) throw new Error('Дождитесь завершения сохранения ТС.');
    group.saving = true;
    try {
      group.onSavingChange?.(true);
      if (!resource.isNewRecord || group.keys.length < 2) return await save(prepareVehicle(resource, data), options);
      const rows: Record<string, unknown>[] = [];
      const drafts = [...group.keys];
      let result: Awaited<ReturnType<typeof save>>;
      let validating: string | undefined;
      // Let each native form validate and omit hidden fields. Its submit callback only
      // resolves after the shared request succeeds, so a failed save resets no form.
      const collect = async (index: number): Promise<void> => {
        validating = drafts[index];
        if (!validating) {
          mergeSharedEdits(rows);
          result = await save(rows, options);
          return;
        }
        const draft = group.forms.get(validating);
        if (!draft) throw new Error('Дождитесь загрузки формы ТС и повторите сохранение.');
        const append = async (values: Record<string, unknown>) => {
          const row = prepareVehicle(draft.resource, values);
          const tokens = vehicleDocumentTokens(draft.resource);
          rows.push(tokens ? { ...row, _workspaceRunDocuments: tokens } : row);
          await collect(index + 1);
          if (draft.resource !== resource) draft.resource.emit('saved', row);
        };
        if (draft.resource === resource) await append(data);
        else await draft.model.submit({}, append);
      };
      try {
        await collect(0);
      } catch (error) {
        if (validating) group.select(validating);
        throw error;
      }
      return result;
    } finally {
      group.saving = false;
      group.onSavingChange?.(false);
    }
  };
  resource.on('saved', (data: VehicleRow | VehicleRow[]) => {
    confirmSharedEdits(resource, data);
    selectedByResource.delete(resource);
  });
}
